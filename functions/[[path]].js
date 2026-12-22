import worker from "../index.js";
import { needsBackend, forwardToBackend } from "../core/backend.js";
import { requestContext } from "../core/runtime.js";

function corsHeaders(request, env) {
  if (/^(false|0|off|no)$/i.test(env.CORS_ENABLED ?? "")) return null;
  const allowed = String(env.CORS_ORIGIN || "*").split(",").map((s) => s.trim().replace(/\/$/, ""));
  const origin = request.headers.get("origin");
  const headers = {
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": request.headers.get("access-control-request-headers") || "*",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Content-Type, Accept-Ranges, ETag",
    "Access-Control-Max-Age": "86400",
  };
  if (allowed.includes("*")) headers["Access-Control-Allow-Origin"] = "*";
  else if (origin && allowed.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

// Successful lookups are kept at the Cloudflare edge for 5 minutes (see Cache-Control).
// Watch and stream links can expire, so they are never cached here.
const CACHEABLE = /^\/(search|map|episodes)\//;

async function handle(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const cache = request.method === "GET" && CACHEABLE.test(url.pathname) ? globalThis.caches?.default : null;

  const hit = await cache?.match(request.url);
  if (hit) return hit;

  const response = needsBackend(url.pathname, env)
    ? await forwardToBackend(request, env)
    : await requestContext.run(context, () => worker.fetch(request, { ...env, context }));

  // Do not keep a response in which any provider failed.
  if (cache && response.status === 200 && !(await response.clone().text()).includes('"error"')) {
    context.waitUntil(cache.put(request.url, response.clone()));
  }
  return response;
}

export async function onRequest(context) {
  const { request, env } = context;
  const cors = corsHeaders(request, env);
  let response;

  if (request.method === "OPTIONS") {
    response = new Response(null, { status: 204 });
  } else {
    try {
      response = await handle(context);
    } catch (error) {
      console.error(error);
      response = Response.json({ error: error.message }, { status: 500 });
    }
  }

  const out = new Response(response.body, response);
  out.headers.delete("Access-Control-Allow-Origin");
  for (const [key, value] of Object.entries(cors ?? {})) out.headers.set(key, value);
  if (out.status >= 400) out.headers.set("Cache-Control", "no-store");
  return out;
}
