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

export async function onRequest(context) {
  const { request, env } = context;
  const cors = corsHeaders(request, env);
  let response;

  if (request.method === "OPTIONS") {
    response = new Response(null, { status: 204 });
  } else {
    try {
      response = needsBackend(new URL(request.url).pathname, env)
        ? await forwardToBackend(request, env)
        : await requestContext.run(context, () => worker.fetch(request, { ...env, context }));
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
