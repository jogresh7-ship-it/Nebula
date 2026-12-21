// Sends selected routes to the Node server (server.js) when BACKEND_URL is set.
const DEFAULT_PROVIDERS = "anipm,pahenime,animenosub,mmani";

export function needsBackend(pathname, env) {
  if (!env.BACKEND_URL) return false;
  const providers = (env.BACKEND_PROVIDERS || DEFAULT_PROVIDERS).split(",").map((p) => p.trim());
  const [route, ...rest] = pathname.split("/").filter(Boolean);
  if (route === "watch" || route === "stream") return providers.includes(rest[0]);
  if (route !== "episodes") return false;
  // /episodes/:id asks every provider, so the whole request goes to the backend.
  return rest.length === 1 || rest.some((p) => providers.includes(p));
}

export async function forwardToBackend(request, env) {
  const url = new URL(request.url);
  const backend = new URL(env.BACKEND_URL);
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.set("accept-encoding", "identity");

  const upstream = await fetch(new URL(url.pathname + url.search, backend), {
    method: request.method, headers, redirect: "manual",
  });

  // The Node server writes its own address into stream links; show the public one instead.
  const publicise = (text) =>
    text.replaceAll(`http://${backend.host}`, url.origin).replaceAll(`https://${backend.host}`, url.origin);

  const out = new Headers(upstream.headers);
  if (out.has("location")) out.set("location", publicise(out.get("location")));
  if (!/json|mpegurl|dash\+xml/i.test(out.get("content-type") ?? "")) {
    return new Response(upstream.body, { status: upstream.status, headers: out });
  }
  out.delete("content-length");
  out.delete("content-encoding");
  return new Response(publicise(await upstream.text()), { status: upstream.status, headers: out });
}
