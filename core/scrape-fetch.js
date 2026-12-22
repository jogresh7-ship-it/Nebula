
/**
 * Shared conservative HTTP transport for public metadata scrapers.
 * Bounded timeouts/body sizes, safe GET retries, Retry-After support,
 * and coalescing of identical concurrent GET requests.
 */
const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_TIMEOUT_MS = 30_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_RETRIES = 2;
const inflight = new Map();

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

function retryDelay(response, attempt) {
  const raw = response?.headers?.get("retry-after");

  if (raw) {
    const seconds = Number(raw);
    const date = Date.parse(raw);

    const ms = Number.isFinite(seconds)
      ? seconds * 1000
      : Number.isFinite(date)
        ? date - Date.now()
        : 0;

    if (ms > 0) return Math.min(2_000, ms);
  }

  return Math.min(1_200, 200 * (2 ** attempt))
    + Math.floor(Math.random() * 100);
}

function requestKey(url, headers) {
  const relevant = Object.entries(headers ?? {})
    .filter(([key]) => !/authorization|cookie/i.test(key))
    .sort(([a], [b]) => a.localeCompare(b));

  return `${url}\n${JSON.stringify(relevant)}`;
}

function requestError(message, status, url) {
  const error = new Error(
    `${message}${status ? ` (HTTP ${status})` : ""}`
  );

  if (status) error.status = status;

  try {
    error.host = new URL(url).host;
  } catch {}

  return error;
}

async function readBounded(response, maxBytes, url) {
  const declared = Number(
    response.headers.get("content-length")
  );

  if (Number.isFinite(declared) && declared > maxBytes) {
    throw requestError(
      `Response too large (${declared} bytes)`,
      response.status,
      url
    );
  }

  const reader = response.body?.getReader();

  if (!reader) return "";

  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      total += value.byteLength;

      if (total > maxBytes) {
        await reader.cancel().catch(() => {});

        throw requestError(
          `Response exceeded ${maxBytes} bytes`,
          response.status,
          url
        );
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }

  const merged = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(merged);
}

async function perform(url, options = {}) {
  const method = String(
    options.method ?? "GET"
  ).toUpperCase();

  const safeToRetry =
    method === "GET" || method === "HEAD";

  const retries = safeToRetry
    ? Math.max(
        0,
        Math.min(
          MAX_RETRIES,
          Number(options.retries ?? MAX_RETRIES)
        )
      )
    : 0;

  const timeoutMs = Math.max(
    1_000,
    Math.min(
      MAX_TIMEOUT_MS,
      Number(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    )
  );

  const maxBytes = Math.max(
    1_024,
    Math.min(
      MAX_BODY_BYTES,
      Number(options.maxBytes ?? MAX_BODY_BYTES)
    )
  );

  const {
    retries: _retries,
    timeoutMs: _timeout,
    maxBytes: _max,
    ...init
  } = options;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();

    const timer = setTimeout(
      () => controller.abort(new Error("Request timed out")),
      timeoutMs
    );

    try {
      const response = await fetch(url, {
        ...init,
        method,
        signal: controller.signal,
      });

      if (
        [429, 503].includes(response.status) ||
        response.status >= 500
      ) {
        if (attempt < retries) {
          await response.body?.cancel().catch(() => {});
          await sleep(retryDelay(response, attempt));
          continue;
        }
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});

        throw requestError(
          "Upstream request failed",
          response.status,
          url
        );
      }

      return {
        response,
        text:
          method === "HEAD"
            ? ""
            : await readBounded(response, maxBytes, url),
      };
    } catch (error) {
      const transient =
        error?.name === "AbortError" ||
        /timed out|fetch failed|network|socket|ECONNRESET|EAI_AGAIN/i
          .test(String(error?.message));

      if (
        error?.status ||
        !transient ||
        attempt >= retries
      ) {
        if (error?.status) throw error;

        throw requestError(
          transient
            ? "Upstream request timed out or failed"
            : "Could not read upstream response",
          undefined,
          url
        );
      }

      await sleep(retryDelay(null, attempt));
    } finally {
      clearTimeout(timer);
    }
  }

  throw requestError(
    "Upstream request failed",
    undefined,
    url
  );
}

export async function scrapeRequest(url, options = {}) {
  const method = String(
    options.method ?? "GET"
  ).toUpperCase();

  if (method !== "GET") {
    return perform(url, options);
  }

  const key = requestKey(String(url), options.headers);

  if (inflight.has(key)) {
    return inflight.get(key);
  }

  const task = perform(url, options)
    .finally(() => inflight.delete(key));

  inflight.set(key, task);

  return task;
}

export async function scrapeText(url, options = {}) {
  return (await scrapeRequest(url, options)).text;
}

export async function scrapeJson(url, options = {}) {
  const { text, response } = await scrapeRequest(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.headers ?? {}),
    },
  });

  try {
    return JSON.parse(text);
  } catch {
    throw requestError(
      "Upstream returned invalid JSON",
      response.status,
      url
    );
  }
}
