
import test from "node:test";
import assert from "node:assert/strict";

import {
  scrapeRequest,
  scrapeText,
} from "../core/scrape-fetch.js";

const originalFetch = globalThis.fetch;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("coalesces concurrent identical GET requests", async () => {
  let calls = 0;

  globalThis.fetch = async () => {
    calls++;

    await new Promise((resolve) =>
      setTimeout(resolve, 10)
    );

    return new Response("ok");
  };

  const [a, b] = await Promise.all([
    scrapeText(
      "https://example.test/catalog",
      { retries: 0 }
    ),
    scrapeText(
      "https://example.test/catalog",
      { retries: 0 }
    ),
  ]);

  assert.equal(a, "ok");
  assert.equal(b, "ok");
  assert.equal(calls, 1);
});

test("retries transient GET responses", async () => {
  let calls = 0;

  globalThis.fetch = async () => {
    calls++;

    return calls === 1
      ? new Response("busy", { status: 503 })
      : new Response("ready");
  };

  assert.equal(
    await scrapeText(
      "https://example.test/retry",
      { retries: 1 }
    ),
    "ready"
  );

  assert.equal(calls, 2);
});

test("does not retry non-idempotent POST requests", async () => {
  let calls = 0;

  globalThis.fetch = async () => {
    calls++;

    return new Response("busy", {
      status: 503,
    });
  };

  await assert.rejects(
    () =>
      scrapeRequest(
        "https://example.test/post",
        {
          method: "POST",
          body: "{}",
        }
      ),
    /HTTP 503/
  );

  assert.equal(calls, 1);
});

test("rejects oversized scraper responses", async () => {
  globalThis.fetch = async () =>
    new Response("x".repeat(2_000));

  await assert.rejects(
    () =>
      scrapeText(
        "https://example.test/large",
        {
          maxBytes: 1_024,
          retries: 0,
        }
      ),
    /too large|exceeded/i
  );
});
