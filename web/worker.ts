// Front door for the Astro app.
// It sends every visitor to https://buildmalaysia.com, adds the security headers
// to every response, and caches rendered pages and generated images.
//
// Every page is rendered from the database, but the data only changes when the
// database is reloaded, so a rendered page is cached in the data center that
// served it, and rendered again once it is an hour old. The old copy is kept
// for 30 days and served whenever that render fails, so a database outage
// leaves every page seen since the last deploy readable; a page never cached
// that can't be rendered gets a 503 that says so, not a blank page. The cache key carries the deployed version, so a new
// deploy never serves HTML that points at the previous build's scripts, and the
// form asked for, so `/2025` as HTML and as Markdown (by `/2025.md` or by
// `Accept: text/markdown`) are two entries and never stand in for each other.
import { handle } from "@astrojs/cloudflare/handler";
import { createScheduledHandler } from "@emdash-cms/cloudflare/worker";
import { withRequestScope } from "@/lib/db";
import { type PageFormat, pageRequest } from "@/lib/representation";
import { LOAD_FAILED_MARKER } from "@/lib/route";

const CANONICAL_HOST = "buildmalaysia.com";
/** How long a cached page is served before it is rendered again. */
const FRESH_MS = 60 * 60 * 1000;
/** How long a cached page is kept, to be served while it can't be rendered again. */
const KEEP_SECONDS = 30 * 24 * 60 * 60;
const RENDERED_AT = "x-rendered-at";
const CACHEABLE_TYPES = [
  "text/html",
  "text/markdown",
  "text/plain",
  "text/csv",
  "application/json",
  "image/",
  "application/atom+xml",
  "application/pdf",
  "application/zip",
];

const SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

// Static assets never reach the Worker, so every GET on the canonical host is a page, an image or a download.
// The CMS admin and API are per user, and blog posts change whenever one is published, so neither is cached here.
function isCacheablePageRequest(request: Request, url: URL): boolean {
  if (url.pathname.startsWith("/_emdash/") || /^\/blog(\/|\.md$|$)/.test(url.pathname)) {
    return false;
  }
  return request.method === "GET" && url.hostname === CANONICAL_HOST;
}

// Browsers revalidate every time, so a deploy shows up on the next page load.
// Set on hits too: the cache hands back its own max-age otherwise.
function forBrowser(page: Response, cacheStatus: "HIT" | "STALE" | "MISS"): Response {
  const response = new Response(page.body, page);
  response.headers.set("cache-control", "public, max-age=0, must-revalidate");
  response.headers.set("x-page-cache", cacheStatus);
  return response;
}

async function servePage(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const cache = await caches.open("pages");
  const page = pageRequest(url, request.headers.get("accept"));
  const key = new URL(url);
  // Set, not parsed as a relative URL: a path starting "//" would become the key's host.
  key.pathname = page.pathname;
  // A brand file is the same whatever the query, so a query must not buy a fresh render of a zip or a PNG.
  if (url.pathname.startsWith("/brand/files/") || url.pathname.startsWith("/brand/make/")) key.search = "";
  key.searchParams.set("__version", env.CF_VERSION_METADATA.id);
  key.searchParams.set("__format", page.format);

  const hit = await cache.match(key);
  if (hit && Date.now() - Number(hit.headers.get(RENDERED_AT)) < FRESH_MS) return forBrowser(hit, "HIT");

  const rendered = await render(request, env, ctx);
  if (!rendered) return hit ? forBrowser(hit, "STALE") : unavailable(page.format);
  if (!isStorable(rendered)) return rendered;

  const response = forBrowser(rendered, "MISS");
  ctx.waitUntil(store(cache, key, response.clone()));
  return response;
}

/**
 * Renders the page, or returns null when it failed. A streamed page sends its 200 before the layout has read the
 * database, so a failed read there shows up as a body that errors or ends before its first byte; waiting for that
 * byte catches it while there is still time to answer with something else.
 */
async function render(request: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  const rendered = await handle(request, env, ctx);
  if (rendered.status >= 500) return null;
  if (!rendered.body) return rendered;
  const reader = rendered.body.getReader();
  let first: ReadableStreamReadResult<Uint8Array>;
  try {
    first = await reader.read();
  } catch (error) {
    console.error(error);
    return null;
  }
  if (first.done) return null;
  const head = first.value;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(head);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return new Response(body, rendered);
}

// Pages, generated images, CSV downloads, the API's answers, the brand files, /llms.txt and the feed, which change only
// on a reload or a deploy.
function isStorable(rendered: Response): boolean {
  const type = rendered.headers.get("content-type") ?? "";
  const cacheable = CACHEABLE_TYPES.some((prefix) => type.startsWith(prefix));
  // A page rendered for a signed-in blog editor carries the editing toolbar and is marked private by EmDash.
  const isPrivate = /\b(private|no-store)\b/.test(rendered.headers.get("cache-control") ?? "");
  return rendered.status === 200 && cacheable && !isPrivate && !rendered.headers.has("set-cookie");
}

// A streamed page has sent its 200 before its body loads, so a body that failed is only visible in the HTML.
async function store(cache: Cache, key: URL, page: Response): Promise<void> {
  const stored = new Response(page.body, page);
  stored.headers.set("cache-control", `public, max-age=0, s-maxage=${KEEP_SECONDS}`);
  stored.headers.set(RENDERED_AT, String(Date.now()));
  if (!(stored.headers.get("content-type") ?? "").startsWith("text/html")) return cache.put(key, stored);
  const html = await stored.text();
  if (html.includes(LOAD_FAILED_MARKER)) return;
  await cache.put(key, new Response(html, stored));
}

const UNAVAILABLE_MARKDOWN = `# This page didn\u2019t load

The figures couldn\u2019t be read from the database just now. Try again in a few minutes.
`;

// Self-contained: the site's own layout reads the database, which is what just failed.
const UNAVAILABLE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>This page didn\u2019t load \u00b7 Build Malaysia</title>
<style>
  body { margin: 0; font: 18px/1.5 system-ui, sans-serif; color: #1a1a1a; background: #fff; }
  main { max-width: 40rem; padding: 4rem 1.5rem; margin: 0 auto; }
  h1 { font-size: 2rem; line-height: 1.2; margin: 0 0 1rem; }
  a { color: inherit; }
</style>
</head>
<body>
<main>
<p><a href="/">Build Malaysia</a></p>
<h1>This page didn\u2019t load</h1>
<p>The figures couldn\u2019t be read from the database just now. <a href="">Try again</a> in a few minutes.</p>
</main>
</body>
</html>
`;

function unavailable(format: PageFormat): Response {
  const markdown = format === "markdown";
  return new Response(markdown ? UNAVAILABLE_MARKDOWN : UNAVAILABLE_HTML, {
    status: 503,
    headers: {
      "content-type": markdown ? "text/markdown; charset=utf-8" : "text/html; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": "120",
    },
  });
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);

  const onCanonicalHttp = url.hostname === CANONICAL_HOST && url.protocol === "http:";
  if (onCanonicalHttp || url.hostname === `www.${CANONICAL_HOST}`) {
    url.protocol = "https:";
    url.hostname = CANONICAL_HOST;
    return Response.redirect(url.toString(), 301);
  }

  if (isCacheablePageRequest(request, url)) return servePage(request, url, env, ctx);
  return handle(request, env, ctx);
}

export default {
  async fetch(request, env, ctx) {
    const routed = await withRequestScope(() => route(request, env, ctx));
    // Copied because redirects and some runtime responses have immutable headers.
    const response = new Response(routed.body, routed);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
    return response;
  },
  // The blog's scheduled posts, backups and upkeep, on the Cron Trigger in wrangler.jsonc.
  scheduled: createScheduledHandler(),
} satisfies ExportedHandler<Env>;
