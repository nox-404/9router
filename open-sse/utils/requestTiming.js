// Request latency timeline.
//
// While a request runs, absolute timestamps (ms) are recorded on a timing object:
//   { receivedAt, completedAt, attempts: [attempt] }
//   attempt = { provider, model, connectionId, status, startAt, sentAt, headersAt,
//               firstByteAt, firstTokenAt, upstreamEndAt, fetches: [{ sentAt, headersAt, status, error }] }
// An attempt is one provider/model/connection try (account or combo fallback);
// a fetch is one upstream HTTP call within it (URL retries, token refresh retry).
//
// serializeTiming() stores it as offsets from receivedAt, and summarizeTiming()
// turns the stored form into the phases shown in the log line and the dashboard.
// Pure module: shared by the engine and the dashboard.

export function createTiming(receivedAt = Date.now()) {
  return { receivedAt, completedAt: null, attempts: [] };
}

export function startAttempt(timing, info = {}) {
  if (!timing) return null;
  const attempt = { ...info, startAt: Date.now(), fetches: [] };
  timing.attempts.push(attempt);
  return attempt;
}

// Set a mark once; later calls keep the first value.
export function mark(target, key, at = Date.now()) {
  if (target && target[key] == null) target[key] = at;
}

export function recordFetch(attempt, fetch) {
  if (!attempt) return;
  attempt.fetches.push(fetch);
  mark(attempt, "sentAt", fetch.sentAt);
}

const ATTEMPT_MARKS = ["startAt", "sentAt", "headersAt", "firstByteAt", "firstTokenAt", "upstreamEndAt"];

export function serializeTiming(timing) {
  if (!timing?.attempts) return undefined;
  const base = timing.receivedAt;
  const rel = (t) => (t == null ? undefined : Math.max(0, t - base));
  return {
    completedAt: rel(timing.completedAt),
    attempts: timing.attempts.map((a) => {
      const out = { provider: a.provider, model: a.model, connectionId: a.connectionId, status: a.status };
      for (const key of ATTEMPT_MARKS) out[key.replace(/At$/, "")] = rel(a[key]);
      out.fetches = a.fetches.map((f) => ({
        sent: rel(f.sentAt), headers: rel(f.headersAt), status: f.status, error: f.error,
      }));
      return out;
    }),
  };
}

const PHASE_ORDER = ["pre", "retries", "headers", "body", "firstToken", "generation", "post"];

/**
 * Break a stored timing (see serializeTiming) into consecutive phases, in ms:
 *   retries    earlier failed attempts / upstream retries before the last fetch
 *   pre        9router work before the upstream call (auth, routing, translation, token savers)
 *   headers    upstream call sent → response headers
 *   body       response headers → full body read (non-streaming responses)
 *   firstToken response headers → first streamed token (queue + prefill on most upstreams)
 *   generation first token → last upstream byte
 *   post       last upstream byte → response finished on our side
 * Phases that were not observed are omitted. Returns null when there is no attempt.
 */
export function summarizeTiming(stored) {
  const attempt = stored?.attempts?.[stored.attempts.length - 1];
  if (!attempt || attempt.start == null) return null;

  const lastFetch = attempt.fetches?.[attempt.fetches.length - 1];
  const sent = lastFetch?.sent ?? attempt.sent;
  const headers = lastFetch?.headers ?? attempt.headers;
  const end = stored.completedAt ?? attempt.upstreamEnd ?? headers;
  if (sent == null) return null;

  // Time spent on earlier attempts plus earlier fetches of this attempt.
  const firstStart = stored.attempts[0].start;
  const firstFetchSent = attempt.fetches?.[0]?.sent ?? sent;
  const retries = (attempt.start - firstStart) + (sent - firstFetchSent);

  // First token falls back to the first byte when no text/reasoning was streamed.
  const firstToken = attempt.firstToken ?? attempt.firstByte;
  const phases = { retries, pre: sent - retries };
  if (headers != null) phases.headers = headers - sent;
  if (firstToken != null && headers != null) {
    phases.firstToken = firstToken - headers;
    if (attempt.upstreamEnd != null) phases.generation = attempt.upstreamEnd - firstToken;
  } else if (headers != null && attempt.upstreamEnd != null) {
    phases.body = attempt.upstreamEnd - headers;
  }
  const upstreamEnd = attempt.upstreamEnd ?? headers;
  if (upstreamEnd != null && end != null) phases.post = end - upstreamEnd;

  const result = { total: end, attempts: stored.attempts.length, phases: {} };
  for (const key of PHASE_ORDER) {
    if (phases[key] != null && phases[key] >= 0 && !(key === "retries" && phases[key] === 0)) {
      result.phases[key] = phases[key];
    }
  }
  // Upstream time to first token, measured from the last upstream call.
  if (firstToken != null) result.upstreamTtft = firstToken - sent;
  return result;
}

export const PHASE_LABELS = {
  retries: "Retries",
  pre: "9router",
  headers: "Upstream headers",
  body: "Upstream body",
  firstToken: "First token",
  generation: "Generation",
  post: "9router post",
};

// End a non-streamed attempt once its body is read: returns the stored timing and
// the phases for the done line.
export function finishTiming(timing, attempt) {
  mark(attempt, "upstreamEndAt");
  if (timing) timing.completedAt = Date.now();
  const stored = serializeTiming(timing);
  const phases = formatTimingPhases(summarizeTiming(stored));
  return { stored, logSuffix: phases ? ` · ${phases}` : "" };
}

const LOG_KEYS = { retries: "retry", pre: "pre", headers: "hdr", body: "body", firstToken: "ttft", generation: "gen", post: "post" };

// Compact phase list for the console DONE line, e.g. "pre 4ms · hdr 210ms · ttft 1.4s · gen 4.8s".
export function formatTimingPhases(summary, estimate = null) {
  if (!summary) return "";
  const fmt = (ms) => (ms >= 10000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`);
  const parts = Object.entries(summary.phases).map(([k, v]) => `${LOG_KEYS[k]} ${fmt(v)}`);
  if (estimate?.queueMs != null) parts.push(`queue~${fmt(estimate.queueMs)}`);
  return parts.join(" · ");
}
