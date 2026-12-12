// The public API over HTTP: GET /api/v1/... answers JSON, and POST /mcp answers the Model Context Protocol's JSON-RPC
// with the same endpoints as tools. Both check their parameters with params.ts before any query runs.
import { ENDPOINTS, SITE_URL, byName, matchPath, type Endpoint, type Outcome } from "@/lib/api/endpoints";
import { fromQuery, jsonSchema, validate, type ParamSpec } from "@/lib/api/params";

const JSON_TYPE = "application/json; charset=utf-8";

/** Anyone may read the API from a browser: it only reads, and nothing it serves is per user. */
const OPEN: Record<string, string> = { "access-control-allow-origin": "*" };

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": JSON_TYPE,
      ...OPEN,
      // worker.ts caches a 200 for an hour and sets the browser's cache-control itself; an error is never kept.
      ...(status === 200 ? {} : { "cache-control": "no-store" }),
      ...headers,
    },
  });
}

function fail(status: number, message: string, parameter?: string): Response {
  return json({ error: { message, ...(parameter ? { parameter } : {}) } }, status);
}

/** An endpoint as /api/v1 and /developers describe it. */
export function describe(endpoint: Endpoint) {
  return {
    name: endpoint.name,
    method: "GET",
    path: endpoint.path,
    summary: endpoint.summary,
    description: endpoint.description,
    parameters: Object.entries(endpoint.params).map(([name, spec]) => describeParam(name, spec)),
    example: `${SITE_URL}${endpoint.example}`,
  };
}

export function describeParam(name: string, spec: ParamSpec) {
  return {
    name,
    in: spec.path ? "path" : "query",
    type: spec.type === "enum" ? "string" : spec.type,
    required: Boolean(spec.required),
    description: spec.description,
    ...(spec.type === "integer" && { minimum: spec.min, maximum: spec.max }),
    ...(spec.type === "enum" && { values: [...spec.values] }),
    ...(spec.type === "string" && { maxLength: spec.maxLength }),
  };
}

function index(): Response {
  return json({
    name: "Build Malaysia API",
    description:
      "Malaysian federal spending, budgets and government contracts, read from the government's own publications. " +
      "Every figure carries the page it is printed on.",
    documentation: `${SITE_URL}/developers`,
    mcp: `${SITE_URL}/mcp`,
    endpoints: ENDPOINTS.map(describe),
  });
}

type Answer = Outcome | { ok: false; status: 400 | 503; message: string; parameter?: string };

async function answer(endpoint: Endpoint, raw: Record<string, unknown>): Promise<Answer> {
  const checked = validate(endpoint.params, raw);
  if (!checked.ok) return { ok: false, status: 400, message: checked.message, parameter: checked.parameter };
  try {
    return await endpoint.run(checked.params);
  } catch (error) {
    console.error(error);
    return {
      ok: false,
      status: 503,
      message: "The figures couldn't be read from the database just now. Try again in a few minutes.",
    };
  }
}

/** Answers a GET under /api/v1. */
export async function handleRest(url: URL): Promise<Response> {
  if (url.pathname === "/api/v1") return index();
  const matched = matchPath(url.pathname);
  if (!matched) return fail(404, `No endpoint at ${url.pathname}. ${SITE_URL}/api/v1 lists them.`);
  const query = fromQuery(url.searchParams);
  if ("duplicate" in query) return fail(400, `${query.duplicate} is given more than once.`, String(query.duplicate));
  for (const name of Object.keys(matched.pathParams)) {
    if (name in query) return fail(400, `Give ${name} in the path, not the query.`, name);
  }
  const outcome = await answer(matched.endpoint, { ...query, ...matched.pathParams });
  if (outcome.ok) return json(outcome.data);
  return fail(outcome.status, outcome.message, "parameter" in outcome ? outcome.parameter : undefined);
}

// ── MCP ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Newest first; the first is offered to a client that asks for one we don't know. */
export const MCP_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;

const INSTRUCTIONS =
  "Malaysian federal spending (audited statements, FY2016 on), budget estimates and MyProcurement contracts. " +
  "Amounts are exact ringgit as decimal strings (fields ending _rm). Every figure has a source: the PDF and page it " +
  "is printed on. Cite it. A vote number (B.nn, P.nn) is a funding line, not a ministry. Start with list_years.";

type Id = string | number | null;

function rpcResult(id: Id, result: unknown): Response {
  return json({ jsonrpc: "2.0", id, result }, 200, { "cache-control": "no-store" });
}

function rpcError(id: Id, code: number, message: string, status = 200): Response {
  return json({ jsonrpc: "2.0", id, error: { code, message } }, status, { "cache-control": "no-store" });
}

export function tools() {
  return ENDPOINTS.map((e) => ({
    name: e.name,
    title: e.summary,
    description: e.description,
    inputSchema: jsonSchema(e.params),
    annotations: { title: e.summary, readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  }));
}

function toolResult(data: unknown, isError = false) {
  const text = typeof data === "string" ? data : JSON.stringify(data);
  return {
    content: [{ type: "text", text }],
    ...(typeof data === "object" && data !== null && !isError ? { structuredContent: data } : {}),
    ...(isError ? { isError: true } : {}),
  };
}

/** Answers a POST to /mcp: one JSON-RPC message, without sessions or streaming, since every tool only reads. */
export async function handleMcp(request: Request): Promise<Response> {
  let message: unknown;
  try {
    message = await request.json();
  } catch {
    return rpcError(null, -32700, "The body is not JSON.", 400);
  }
  if (Array.isArray(message)) return rpcError(null, -32600, "Send one message at a time; batches are not taken.", 400);
  if (typeof message !== "object" || message === null) return rpcError(null, -32600, "Not a JSON-RPC message.", 400);
  const { jsonrpc, id, method, params } = message as Record<string, unknown>;
  const validId = id === undefined || typeof id === "string" || typeof id === "number";
  if (jsonrpc !== "2.0" || typeof method !== "string" || !validId) {
    return rpcError(null, -32600, "Not a JSON-RPC 2.0 request.", 400);
  }
  // A notification, such as notifications/initialized, wants no answer.
  if (id === undefined) return new Response(null, { status: 202, headers: OPEN });

  const args = (typeof params === "object" && params !== null ? params : {}) as Record<string, unknown>;
  switch (method) {
    case "initialize": {
      const asked = args.protocolVersion;
      const version = MCP_VERSIONS.find((v) => v === asked) ?? MCP_VERSIONS[0];
      return rpcResult(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "buildmalaysia", title: "Build Malaysia", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: tools() });
    case "tools/call": {
      const endpoint = typeof args.name === "string" ? byName(args.name) : undefined;
      if (!endpoint) return rpcError(id, -32602, `No tool ${JSON.stringify(args.name)}.`);
      const input = args.arguments ?? {};
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        return rpcError(id, -32602, "arguments must be an object.");
      }
      const outcome = await answer(endpoint, input as Record<string, unknown>);
      return rpcResult(id, outcome.ok ? toolResult(outcome.data) : toolResult(outcome.message, true));
    }
    default:
      return rpcError(id, -32601, `No method ${method}.`);
  }
}

/** The headers a browser asks about before it posts JSON to /mcp from another site. */
export function mcpPreflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      ...OPEN,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, accept, mcp-protocol-version, mcp-session-id",
      "access-control-max-age": "86400",
    },
  });
}

/** GET /mcp: this server never opens a stream, so a client falls back to POST alone. */
export function mcpNoStream(): Response {
  return new Response(null, { status: 405, headers: { ...OPEN, allow: "POST, OPTIONS" } });
}
