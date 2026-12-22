import test from "node:test";
import assert from "node:assert/strict";
import worker from "../index.js";
import { onRequest } from "../functions/[[path]].js";

const get = (path) => worker.fetch(new Request("http://x" + path), {});

test("info page", async () => {
  assert.equal((await get("/info")).status, 200);
});

test("wrong URLs return 404", async () => {
  for (const path of ["/map/abc", "/nothing", "/watch/nope"]) assert.equal((await get(path)).status, 404);
});

test("unknown provider returns 400", async () => {
  assert.equal((await get("/episodes/nope/1")).status, 400);
});

test("successful lookups are cached", async (t) => {
  const store = new Map();
  globalThis.caches = { default: { match: async (k) => store.get(k)?.clone(), put: async (k, v) => store.set(k, v) } };
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({ data: { Page: { media: [] } } }));
  const jobs = [];
  const call = () => onRequest({ request: new Request("http://x/search/test"), env: {}, waitUntil: (p) => jobs.push(p) });
  await call();
  await Promise.all(jobs);
  assert.equal((await call()).status, 200);
  assert.equal(upstream.mock.callCount(), 1);
  delete globalThis.caches;
});
