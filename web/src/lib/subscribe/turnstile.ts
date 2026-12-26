// Cloudflare Turnstile: checks that a browser, not a script posting straight to the API, sent the form.
// https://developers.cloudflare.com/turnstile/get-started/server-side-validation/

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_LENGTH = 2048;

/** Whether Cloudflare issued this token to a visitor. False when it can't be asked, so an outage never lets bots send. */
export async function passedTurnstile(opts: { token: string; secret: string; ip: string | null }): Promise<boolean> {
  if (!opts.token || opts.token.length > MAX_TOKEN_LENGTH) return false;

  const body = new URLSearchParams({ secret: opts.secret, response: opts.token });
  if (opts.ip) body.set("remoteip", opts.ip);
  try {
    const res = await fetch(SITEVERIFY, { method: "POST", body });
    const result: unknown = await res.json();
    if (typeof result === "object" && result !== null && "success" in result && result.success === true) return true;
    console.warn("[subscribe] Turnstile refused", res.status, JSON.stringify(result));
  } catch (err) {
    console.error("[subscribe] Turnstile check failed", err);
  }
  return false;
}
