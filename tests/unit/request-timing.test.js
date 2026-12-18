import { describe, it, expect, vi } from "vitest";
import {
  createTiming, startAttempt, recordFetch, mark, serializeTiming, summarizeTiming, formatTimingPhases,
} from "../../open-sse/utils/requestTiming.js";

vi.mock("@/lib/usageDb", () => ({ getRequestDetails: async () => ({ details: [] }) }));
const { estimateFromSamples } = await import("../../src/lib/latencyEstimator.js");

describe("request timing", () => {
  it("breaks a streamed request into phases", () => {
    const t = createTiming(1000);
    const a = startAttempt(t, { provider: "p", model: "m" });
    a.startAt = 1002;
    recordFetch(a, { sentAt: 1010, headersAt: 1210, status: 200 });
    mark(a, "firstByteAt", 1250);
    mark(a, "firstTokenAt", 1400);
    mark(a, "upstreamEndAt", 3400);
    t.completedAt = 3405;

    const stored = serializeTiming(t);
    expect(stored.attempts[0]).toMatchObject({ start: 2, sent: 10, firstToken: 400, upstreamEnd: 2400 });

    const summary = summarizeTiming(stored);
    expect(summary.total).toBe(2405);
    expect(summary.phases).toEqual({ pre: 10, headers: 200, firstToken: 190, generation: 2000, post: 5 });
    expect(summary.upstreamTtft).toBe(390);
    expect(formatTimingPhases(summary, { queueMs: 300 })).toBe("pre 10ms · hdr 200ms · ttft 190ms · gen 2000ms · post 5ms · queue~300ms");
  });

  it("counts earlier attempts and upstream retries as retries", () => {
    const t = createTiming(0);
    const first = startAttempt(t, { provider: "p", model: "a" });
    first.startAt = 5;
    recordFetch(first, { sentAt: 10, headersAt: 500, status: 429 });
    const second = startAttempt(t, { provider: "p", model: "b" });
    second.startAt = 600;
    recordFetch(second, { sentAt: 610, error: "socket hang up" });
    recordFetch(second, { sentAt: 900, headersAt: 1000, status: 200 });
    mark(second, "upstreamEndAt", 1500);
    t.completedAt = 1500;

    const summary = summarizeTiming(serializeTiming(t));
    expect(summary.attempts).toBe(2);
    expect(summary.phases.retries).toBe(595 + 290);
    expect(summary.phases.pre).toBe(900 - 885);
    expect(summary.phases.headers).toBe(100);
    expect(summary.phases.body).toBe(500);
  });

  it("returns null without attempts", () => {
    expect(summarizeTiming(undefined)).toBeNull();
    expect(summarizeTiming({ attempts: [] })).toBeNull();
  });
});

describe("queue estimate", () => {
  const history = [
    ...[300, 320, 350, 400, 900].map((ttft) => ({ ttft, uncached: 50 })),
    // 10k tokens/s prefill when not queued; slower samples were queued.
    { ttft: 1000, uncached: 10000 },
    { ttft: 2000, uncached: 20000 },
    { ttft: 5000, uncached: 10000 },
    { ttft: 9000, uncached: 20000 },
  ];

  it("splits upstream ttft into prefill and queue", () => {
    const est = estimateFromSamples(history, { ttft: 5300, uncached: 20000 });
    expect(est.baseMs).toBe(300);
    expect(est.prefillTokPerSec).toBe(10000);
    expect(est.prefillMs).toBe(2000);
    expect(est.queueMs).toBe(3300);
  });

  it("reports no queue when the request was as fast as expected", () => {
    expect(estimateFromSamples(history, { ttft: 250, uncached: 50 }).queueMs).toBe(0);
  });

  it("needs enough history", () => {
    expect(estimateFromSamples(history.slice(0, 3), { ttft: 1000, uncached: 50 })).toBeNull();
  });
});
