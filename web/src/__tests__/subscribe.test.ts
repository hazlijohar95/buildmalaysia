import { describe, it, expect, vi, afterEach } from "vitest";
import { createToken, verifyToken } from "@/lib/subscribe/token";
import { isValidEmail, normalizeEmail } from "@/lib/subscribe/email";
import type { SubscribeEnv } from "@/lib/subscribe/env";
import { confirm, subscribe } from "@/lib/subscribe/handlers";

const SECRET = "test-secret-for-subscribe";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const ENV: SubscribeEnv = {
  resendApiKey: "re_test_key",
  subscribeSecret: SECRET,
  turnstileSecret: "turnstile_test_secret",
  alertList: { segmentId: "seg_test_123", topicId: "topic_test_456" },
  subscribeLimiter: undefined,
};

// ── Token ────────────────────────────────────────────────────────────────────

describe("token round-trip", () => {
  it("verifies a freshly minted token", async () => {
    const token = await createToken("user@example.com", SECRET);
    const result = await verifyToken(token, SECRET);
    expect(result).toEqual({ ok: true, email: "user@example.com" });
  });

  it("rejects an expired token", async () => {
    const eightDaysAgo = Date.now() - 8 * 24 * 3600 * 1000;
    const token = await createToken("user@example.com", SECRET, eightDaysAgo);
    const result = await verifyToken(token, SECRET);
    expect(result).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects a tampered payload", async () => {
    const token = await createToken("user@example.com", SECRET);
    const [payload, sig] = token.split(".");
    const tampered = payload.slice(0, -2) + "XX" + "." + sig;
    const result = await verifyToken(tampered, SECRET);
    expect(result).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a tampered signature", async () => {
    const token = await createToken("user@example.com", SECRET);
    const tampered = token.slice(0, -4) + "XXXX";
    const result = await verifyToken(tampered, SECRET);
    expect(result).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a token signed with the wrong secret", async () => {
    const token = await createToken("user@example.com", SECRET);
    const result = await verifyToken(token, "different-secret");
    expect(result).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a malformed token with no dot", async () => {
    const result = await verifyToken("nodotintoken", SECRET);
    expect(result).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects an empty token", async () => {
    const result = await verifyToken("", SECRET);
    expect(result).toEqual({ ok: false, reason: "invalid" });
  });
});

// ── Email validation ─────────────────────────────────────────────────────────

describe("email validation", () => {
  it("accepts a normal address", () => {
    expect(isValidEmail("user@example.com")).toBe(true);
  });

  it("accepts an address with a subdomain", () => {
    expect(isValidEmail("user@mail.example.co.uk")).toBe(true);
  });

  it("rejects a missing @", () => {
    expect(isValidEmail("notanemail")).toBe(false);
  });

  it("rejects a missing TLD", () => {
    expect(isValidEmail("user@example")).toBe(false);
  });

  it("rejects an address longer than 254 chars", () => {
    const long = "a".repeat(249) + "@b.com"; // 249 + 6 = 255 chars
    expect(long.length).toBeGreaterThan(254);
    expect(isValidEmail(long)).toBe(false);
  });

  it("normalizes to lowercase and strips whitespace", () => {
    expect(normalizeEmail("  USER@Example.COM  ")).toBe("user@example.com");
  });
});

// ── POST /api/subscribe ───────────────────────────────────────────────────────

describe("POST /api/subscribe", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function callPost(fields: Record<string, string>, env: SubscribeEnv = ENV) {
    return subscribe(
      new Request("http://localhost/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields).toString(),
      }),
      env,
    );
  }

  /** Answers Turnstile's siteverify with `turnstile` and Resend with `resend`, and records the calls. */
  function stubFetch({ turnstile = { success: true } as unknown, resendStatus = 200 } = {}) {
    const mockFetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async (url) =>
      url === SITEVERIFY ? Response.json(turnstile) : Response.json({ id: "abc" }, { status: resendStatus }),
    );
    vi.stubGlobal("fetch", mockFetch);
    return mockFetch;
  }

  const SIGN_UP = { email: "user@example.com", _honey: "", "cf-turnstile-response": "token" };

  it("checks the Turnstile token, then emails the link and redirects to ?sent=1", async () => {
    const mockFetch = stubFetch();

    const res = await callPost(SIGN_UP);

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/subscribe?sent=1");
    expect(mockFetch).toHaveBeenCalledTimes(2);

    const [verifyUrl, verifyInit] = mockFetch.mock.calls[0];
    expect(verifyUrl).toBe(SITEVERIFY);
    expect(String(verifyInit.body)).toBe("secret=turnstile_test_secret&response=token");

    const [url, init] = mockFetch.mock.calls[1];
    expect(url).toBe("https://api.resend.com/emails");
    const reqHeaders = init.headers as Record<string, string>;
    expect(reqHeaders["Authorization"]).toBe("Bearer re_test_key");

    const body = JSON.parse(init.body as string);
    expect(body.to).toEqual(["user@example.com"]);
    expect(body.from).toBe("Build Malaysia <alerts@buildmalaysia.com>");
    expect(body.html).toContain("buildmalaysia.com/subscribe/confirm?token=");
  });

  it("normalizes email before sending", async () => {
    const mockFetch = stubFetch();

    await callPost({ ...SIGN_UP, email: "  User@EXAMPLE.COM  " });

    const body = JSON.parse(mockFetch.mock.calls[1][1].body as string);
    expect(body.to).toEqual(["user@example.com"]);
  });

  it("redirects to ?error=invalid for a bad email", async () => {
    const res = await callPost({ email: "notanemail", _honey: "" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/subscribe?error=invalid");
  });

  it("redirects to ?sent=1 when honeypot fires, without calling Resend", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const res = await callPost({ email: "user@example.com", _honey: "bot-filled" });
    expect(res.headers.get("location")).toBe("/subscribe?sent=1");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("says sign-up is unavailable when RESEND_API_KEY is missing", async () => {
    const res = await callPost({ email: "user@example.com", _honey: "" }, { ...ENV, resendApiKey: undefined });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/subscribe?error=unavailable");
  });

  it("says sign-up is unavailable when TURNSTILE_SECRET_KEY is missing", async () => {
    const res = await callPost(SIGN_UP, { ...ENV, turnstileSecret: undefined });
    expect(res.headers.get("location")).toBe("/subscribe?error=unavailable");
  });

  it("sends nothing for a form posted without a Turnstile token", async () => {
    const mockFetch = stubFetch();
    const res = await callPost({ email: "stranger@example.com", _honey: "" });
    expect(res.headers.get("location")).toBe("/subscribe?error=check");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends nothing when Turnstile refuses the token", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const mockFetch = stubFetch({ turnstile: { success: false, "error-codes": ["timeout-or-duplicate"] } });
    const res = await callPost(SIGN_UP);
    expect(res.headers.get("location")).toBe("/subscribe?error=check");
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([SITEVERIFY]);
  });

  it("sends nothing when Turnstile can't be reached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const mockFetch = vi.fn().mockRejectedValue(new Error("network"));
    vi.stubGlobal("fetch", mockFetch);
    const res = await callPost(SIGN_UP);
    expect(res.headers.get("location")).toBe("/subscribe?error=check");
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("redirects to ?error=retry on a Resend 500", async () => {
    stubFetch({ resendStatus: 500 });
    const res = await callPost(SIGN_UP);
    expect(res.headers.get("location")).toBe("/subscribe?error=retry");
  });
});

// ── POST /api/subscribe/confirm ───────────────────────────────────────────────

describe("POST /api/subscribe/confirm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function callConfirm(token: string, env: SubscribeEnv = ENV) {
    return confirm(
      new Request("http://localhost/api/subscribe/confirm", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }).toString(),
      }),
      env,
    );
  }

  it("creates a Resend contact and redirects to ?confirmed=1", async () => {
    const token = await createToken("user@example.com", SECRET);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ object: "contact", id: "cid" }), { status: 200 })),
    );

    const res = await callConfirm(token);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/subscribe?confirmed=1");
  });

  it("calls Resend /contacts with correct URL, auth and body", async () => {
    const token = await createToken("user@example.com", SECRET);
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ object: "contact", id: "cid" }), { status: 200 }));
    vi.stubGlobal("fetch", mockFetch);

    await callConfirm(token);

    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/contacts");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer re_test_key");

    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      email: "user@example.com",
      segments: [{ id: "seg_test_123" }],
      topics: [{ id: "topic_test_456", subscription: "opt_in" }],
    });
  });

  it("opts an existing contact in to the topic without touching its global unsubscribe flag", async () => {
    const token = await createToken("user@example.com", SECRET);
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "Contact already exists" }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ object: "contact", id: "cid" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "seg_test_123" }), { status: 200 }));
    vi.stubGlobal("fetch", mockFetch);

    const res = await callConfirm(token);

    expect(res.headers.get("location")).toBe("/subscribe?confirmed=1");
    const calls = (mockFetch.mock.calls as [string, RequestInit][]).map(([url, init]) => [init.method, url, init.body]);
    expect(calls.slice(1)).toEqual([
      [
        "PATCH",
        "https://api.resend.com/contacts/user%40example.com/topics",
        JSON.stringify({ topics: [{ id: "topic_test_456", subscription: "opt_in" }] }),
      ],
      ["POST", "https://api.resend.com/contacts/user%40example.com/segments/seg_test_123", undefined],
    ]);
  });

  it("redirects back to confirm page on an invalid token", async () => {
    const res = await callConfirm("not.a.valid.token");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/subscribe/confirm?token=");
  });

  it("redirects back to confirm page on an expired token", async () => {
    const old = await createToken("user@example.com", SECRET, Date.now() - 8 * 24 * 3600 * 1000);
    const res = await callConfirm(old);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/subscribe/confirm?token=");
  });

  it("redirects to ?error=retry on a Resend failure", async () => {
    const token = await createToken("user@example.com", SECRET);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("fail", { status: 500 })));
    const res = await callConfirm(token);
    expect(res.headers.get("location")).toBe("/subscribe?error=retry");
  });

  it("redirects to ?error=retry when config is missing", async () => {
    const token = await createToken("user@example.com", SECRET);
    const res = await callConfirm(token, { ...ENV, alertList: undefined });
    expect(res.headers.get("location")).toBe("/subscribe?error=retry");
  });
});
