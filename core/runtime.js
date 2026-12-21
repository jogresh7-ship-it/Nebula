import { AsyncLocalStorage } from "node:async_hooks";

export const IS_WORKER = globalThis.navigator?.userAgent === "Cloudflare-Workers";
export const requestContext = new AsyncLocalStorage();
