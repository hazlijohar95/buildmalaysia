import type { APIRoute } from "astro";
import { handleMcp, mcpNoStream, mcpPreflight } from "@/lib/api/http";

// The API's endpoints as Model Context Protocol tools, over Streamable HTTP without sessions; /developers explains.
export const POST: APIRoute = ({ request }) => handleMcp(request);
export const GET: APIRoute = () => mcpNoStream();
export const OPTIONS: APIRoute = () => mcpPreflight();
