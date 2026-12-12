import type { APIRoute } from "astro";
import { handleRest } from "@/lib/api/http";

// Every endpoint under /api/v1 is declared in src/lib/api/endpoints.ts; /developers documents them.
export const GET: APIRoute = ({ url }) => handleRest(url);
