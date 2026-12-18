import { AsyncLocalStorage } from "node:async_hooks";
import { createTiming } from "./requestTiming.js";

// One timing object per client request, shared by every attempt (account and
// combo fallbacks) made while serving it. See ./requestTiming.js.
const storage = new AsyncLocalStorage();

export function runWithRequestTiming(fn, receivedAt = Date.now()) {
  return storage.run(createTiming(receivedAt), fn);
}

export function getRequestTiming() {
  return storage.getStore() || null;
}
