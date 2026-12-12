// The API's parameter checks, its formats and its two front doors. Nothing here reaches the database: every request
// below is refused, or answered, before a query would run.
import { describe, expect, it } from "vitest";
import { ENDPOINTS, matchPath } from "@/lib/api/endpoints";
import { cite, citeSpread, ringgit } from "@/lib/api/format";
import { handleMcp, handleRest, tools } from "@/lib/api/http";
import { fromQuery, jsonSchema, validate, type ParamSpec } from "@/lib/api/params";
import type { Sen } from "@/lib/money";

const sen = (n: number) => n as Sen;

describe("ringgit", () => {
  it("writes exact ringgit with two places", () => {
    expect(ringgit(sen(123456789))).toBe("1234567.89");
    expect(ringgit(sen(5))).toBe("0.05");
    expect(ringgit(sen(-150))).toBe("-1.50");
    expect(ringgit(sen(0))).toBe("0.00");
    expect(ringgit(null)).toBeNull();
  });

  it("keeps the largest figures exact", () => {
    expect(ringgit(sen(Number.MAX_SAFE_INTEGER))).toBe("90071992547409.91");
  });
});

describe("citations", () => {
  it("opens the PDF at the page", () => {
    expect(cite("https://x.gov.my/a.pdf", 103, 98)).toEqual({
      document_url: "https://x.gov.my/a.pdf",
      pdf_page: 103,
      book_page: 98,
      url: "https://x.gov.my/a.pdf#page=103",
    });
  });

  it("cites a spread's right-hand page, where the year's figures are", () => {
    expect(citeSpread("https://x.gov.my/a.pdf", 214, 208)).toMatchObject({ pdf_page: 215, book_page: 209 });
  });
});

describe("validate", () => {
  const specs: Record<string, ParamSpec> = {
    year: { type: "integer", description: "", min: 2000, max: 2100, required: true },
    kind: { type: "enum", description: "", values: ["a", "b"] },
    q: { type: "string", description: "", maxLength: 5 },
  };

  it("reads numbers from a query string or a JSON call alike", () => {
    expect(validate(specs, { year: "2024" })).toEqual({ ok: true, params: { year: 2024 } });
    expect(validate(specs, { year: 2024, kind: "b" })).toEqual({ ok: true, params: { year: 2024, kind: "b" } });
  });

  it("refuses what it does not declare instead of ignoring it", () => {
    expect(validate(specs, { year: "2024", yaer: "2023" })).toMatchObject({ ok: false, parameter: "yaer" });
  });

  it("refuses a missing, malformed or out-of-range value", () => {
    expect(validate(specs, {})).toMatchObject({ ok: false, parameter: "year" });
    expect(validate(specs, { year: "20x4" })).toMatchObject({ ok: false, parameter: "year" });
    expect(validate(specs, { year: "1999" })).toMatchObject({ ok: false, parameter: "year" });
    expect(validate(specs, { year: 2024.5 })).toMatchObject({ ok: false, parameter: "year" });
    expect(validate(specs, { year: "2024", kind: "c" })).toMatchObject({ ok: false, parameter: "kind" });
    expect(validate(specs, { year: "2024", q: "toolong" })).toMatchObject({ ok: false, parameter: "q" });
    expect(validate(specs, { year: "2024", q: "a\u0000b" })).toMatchObject({ ok: false, parameter: "q" });
  });

  it("refuses a parameter given twice in a query", () => {
    expect(fromQuery(new URLSearchParams("year=2024&year=2025"))).toEqual({ duplicate: "year" });
  });

  it("gives MCP clients a schema that allows nothing else", () => {
    expect(jsonSchema(specs)).toMatchObject({
      type: "object",
      required: ["year"],
      additionalProperties: false,
      properties: { year: { type: "integer", minimum: 2000, maximum: 2100 }, kind: { enum: ["a", "b"] } },
    });
  });
});

describe("endpoints", () => {
  it("have unique names and paths", () => {
    expect(new Set(ENDPOINTS.map((e) => e.name)).size).toBe(ENDPOINTS.length);
    expect(new Set(ENDPOINTS.map((e) => e.path)).size).toBe(ENDPOINTS.length);
  });

  it("declare every path parameter they use", () => {
    for (const e of ENDPOINTS) {
      const inPath = [...e.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      const declared = Object.entries(e.params)
        .filter(([, s]) => s.path)
        .map(([n]) => n)
        .sort();
      expect(inPath, e.name).toEqual(declared);
    }
  });

  it("each have an example that routes back to them", () => {
    for (const e of ENDPOINTS) {
      const url = new URL(e.example, "https://buildmalaysia.com");
      expect(matchPath(url.pathname)?.endpoint.name, e.example).toBe(e.name);
      const { endpoint, pathParams } = matchPath(url.pathname)!;
      const raw = { ...Object.fromEntries(url.searchParams), ...pathParams };
      expect(validate(endpoint.params, raw).ok, e.example).toBe(true);
    }
  });

  it("route a path to its endpoint", () => {
    expect(matchPath("/api/v1/spending/2024")).toMatchObject({ pathParams: { year: "2024" } });
    expect(matchPath("/api/v1/votes/B.63")?.endpoint.name).toBe("get_vote");
    expect(matchPath("/api/v1/votes")?.endpoint.name).toBe("list_votes");
    expect(matchPath("/api/v1/votes/B.63/extra")).toBeNull();
    expect(matchPath("/api/v1/nothing")).toBeNull();
  });
});

const get = (path: string) => handleRest(new URL(path, "https://buildmalaysia.com"));

describe("GET /api/v1", () => {
  it("lists every endpoint", async () => {
    const res = await get("/api/v1");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const body = (await res.json()) as { endpoints: { name: string }[] };
    expect(body.endpoints.map((e) => e.name)).toEqual(ENDPOINTS.map((e) => e.name));
  });

  it("says why it refuses, and is never cached when it does", async () => {
    const cases: [string, number, string | undefined][] = [
      ["/api/v1/nothing", 404, undefined],
      ["/api/v1/spending/20x4", 400, "year"],
      ["/api/v1/spending/2024?year=2024", 400, "year"],
      ["/api/v1/votes?year=2024&year=2025", 400, "year"],
      ["/api/v1/votes", 400, "year"],
      ["/api/v1/votes?year=2024&kind=both", 400, "kind"],
      ["/api/v1/votes/X.99?year=2024", 400, "code"],
      ["/api/v1/datasets/no-such?year=2024", 400, "id"],
      ["/api/v1/datasets/operating-lines?year=2024&limit=5000", 400, "limit"],
      ["/api/v1/contracts?page=0", 400, "page"],
      ["/api/v1/years?format=csv", 400, "format"],
    ];
    for (const [path, status, parameter] of cases) {
      const res = await get(path);
      expect(res.status, path).toBe(status);
      expect(res.headers.get("cache-control"), path).toBe("no-store");
      const body = (await res.json()) as { error: { message: string; parameter?: string } };
      expect(body.error.message, path).toBeTruthy();
      expect(body.error.parameter, path).toBe(parameter);
    }
  });
});

const rpc = (body: unknown) =>
  handleMcp(
    new Request("https://buildmalaysia.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

describe("POST /mcp", () => {
  it("agrees a protocol version", async () => {
    const res = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    const body = (await res.json()) as { id: number; result: { protocolVersion: string; capabilities: object } };
    expect(body.id).toBe(1);
    expect(body.result.protocolVersion).toBe("2025-03-26");
    expect(body.result.capabilities).toHaveProperty("tools");

    const newer = await rpc({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2099-01-01" } });
    expect(((await newer.json()) as { result: { protocolVersion: string } }).result.protocolVersion).toBe("2025-06-18");
  });

  it("acknowledges a notification with no body", async () => {
    const res = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(res.status).toBe(202);
    expect(await res.text()).toBe("");
  });

  it("lists one read-only tool per endpoint", async () => {
    const res = await rpc({ jsonrpc: "2.0", id: "t", method: "tools/list" });
    const body = (await res.json()) as { result: { tools: ReturnType<typeof tools> } };
    expect(body.result.tools.map((t) => t.name)).toEqual(ENDPOINTS.map((e) => e.name));
    for (const t of body.result.tools) {
      expect(t.annotations.readOnlyHint).toBe(true);
      expect(t.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
    }
  });

  it("answers bad arguments as a tool error the model can read", async () => {
    const res = await rpc({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_spending", arguments: { year: "last year" } },
    });
    const body = (await res.json()) as { result: { isError: boolean; content: { text: string }[] } };
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toMatch(/year/);
  });

  it("refuses what is not one JSON-RPC request", async () => {
    const codes = async (body: unknown) => ((await (await rpc(body)).json()) as { error: { code: number } }).error.code;
    expect(await codes("{not json")).toBe(-32700);
    expect(await codes([{ jsonrpc: "2.0", id: 1, method: "ping" }])).toBe(-32600);
    expect(await codes({ id: 1, method: "ping" })).toBe(-32600);
    expect(await codes({ jsonrpc: "2.0", id: 1, method: "resources/list" })).toBe(-32601);
    expect(await codes({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "drop_tables" } })).toBe(-32602);
  });
});
