import { IS_WORKER } from "./runtime.js";
import { getProxyUrl } from "./proxy.js";

const sessions = new Map();
// Held in a variable so the Workers bundler does not try to bundle the native module.
const NATIVE_CLIENT = "wreq-js";

// Workers cannot imitate a browser TLS fingerprint. This keeps cookies from warm-up
// requests, but sites that check the fingerprint may still block it.
async function workerFetch(url, warm, request) {
  const jar = new Map();
  const send = async (target, init) => {
    const headers = new Headers(init.headers);
    if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await fetch(target, { ...init, headers });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1));
    }
    return response;
  };
  for (const item of warm) {
    const response = await send(item.url, { method: item.method ?? "GET", headers: item.headers, body: item.body });
    await response.arrayBuffer();
  }
  return send(url, request);
}

function sessionKey(name, browser, os) {
  return `${name}:${browser}:${os}`;
}

async function getSession(name, browser, os) {
  const key = sessionKey(name, browser, os);
  let current = sessions.get(key);
  if (!current) {
    current = import(NATIVE_CLIENT)
      .then(({ createSession }) => {
        const proxy = getProxyUrl();
        return createSession({ browser, os, ...(proxy ? { proxy } : {}) });
      })
      .catch((error) => {
        sessions.delete(key);
        throw error;
      });
    sessions.set(key, current);
  }
  return current;
}

export async function wreqFetch(url, options = {}) {
  const {
    session = "default",
    browser = "chrome_149",
    os = "windows",
    warm = [],
    ...request
  } = options;
  if (IS_WORKER) return workerFetch(url, warm, request);
  const client = await getSession(session, browser, os);
  for (const item of warm) {
    await client.fetch(item.url, {
      method: item.method ?? "GET",
      headers: item.headers,
      body: item.body,
      redirect: item.redirect ?? "follow",
    });
  }
  return client.fetch(url, request);
}

export async function closeWreqSessions() {
  const active = [...sessions.values()];
  sessions.clear();
  await Promise.all(active.map(async (current) => {
    const client = await current;
    await client.close();
  }));
}
