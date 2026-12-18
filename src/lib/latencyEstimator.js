import { getRequestDetails } from "@/lib/usageDb";
import { canonicalizeUsage } from "open-sse/utils/usageTracking.js";
import { summarizeTiming } from "open-sse/utils/requestTiming.js";

// Upstreams don't report how long a request waited in their queue, so estimate it.
// Per provider/model, learn from recent streaming requests:
//   base: floor of time to first token for small uncached prompts (network + scheduling)
//   rate: prefill throughput, a high percentile of uncached tokens / ttft on large
//         prompts, i.e. how fast the model goes when nothing is queued
// For a request, expected = max(base, uncached / rate); the rest of its upstream
// time to first token is reported as queue wait. It is an estimate, labeled as such.

const MAX_SAMPLES = 300;
const MIN_SAMPLES = 5;
const LARGE_PROMPT_TOKENS = 2000;
const SEED_RECORDS = 1000;

const samplesByModel = new Map();
let seeded = null;

function uncachedTokens(tokens) {
  const usage = canonicalizeUsage(tokens);
  if (!usage) return null;
  return Math.max(0, (usage.prompt_tokens || 0) - (usage.cached_tokens || 0));
}

// Upstream time to first token: from the stored timeline, or the legacy latency
// field for streaming requests recorded before timelines existed.
function upstreamTtft(detail) {
  const summary = summarizeTiming(detail.timing);
  if (summary?.upstreamTtft != null) return summary.upstreamTtft;
  const { ttft, total } = detail.latency || {};
  return ttft > 0 && ttft < total ? ttft : null;
}

function addSample(key, sample) {
  let samples = samplesByModel.get(key);
  if (!samples) samplesByModel.set(key, (samples = []));
  samples.push(sample);
  if (samples.length > MAX_SAMPLES) samples.shift();
}

function sampleFrom(detail) {
  if (detail?.status !== "success") return null;
  const ttft = upstreamTtft(detail);
  const uncached = uncachedTokens(detail.tokens);
  if (ttft == null || uncached == null) return null;
  return { ttft, uncached };
}

async function seed() {
  try {
    const { details } = await getRequestDetails({ page: 1, pageSize: SEED_RECORDS });
    for (const detail of [...details].reverse()) {
      const sample = sampleFrom(detail);
      if (sample) addSample(`${detail.provider}/${detail.model}`, sample);
    }
  } catch {
    // Estimates are best-effort; start empty.
  }
}

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

export function estimateFromSamples(samples, { ttft, uncached }) {
  if (!samples || samples.length < MIN_SAMPLES) return null;

  const small = samples.filter((s) => s.uncached < LARGE_PROMPT_TOKENS).map((s) => s.ttft).sort((a, b) => a - b);
  const baseMs = small.length >= 3 ? percentile(small, 0.1) : 0;

  const rates = samples
    .filter((s) => s.uncached >= LARGE_PROMPT_TOKENS && s.ttft > 0)
    .map((s) => s.uncached / s.ttft)
    .sort((a, b) => a - b);
  const rate = rates.length >= 3 ? percentile(rates, 0.9) : null;
  if (!rate && !small.length) return null;

  const expected = Math.max(baseMs, rate ? uncached / rate : 0);
  const prefillMs = Math.round(Math.min(ttft, expected));
  return {
    prefillMs,
    queueMs: Math.max(0, Math.round(ttft - prefillMs)),
    baseMs: Math.round(baseMs),
    prefillTokPerSec: rate ? Math.round(rate * 1000) : null,
    samples: samples.length,
  };
}

/**
 * Estimate queue vs prefill for a finished streaming request, then learn from it.
 * Returns null when there is not enough history for this model yet.
 */
export async function estimateQueue({ provider, model, tokens, timing }) {
  if (!seeded) seeded = seed();
  await seeded;

  const key = `${provider}/${model}`;
  const sample = sampleFrom({ status: "success", tokens, timing });
  if (!sample) return null;

  const estimate = estimateFromSamples(samplesByModel.get(key), sample);
  addSample(key, sample);
  return estimate;
}
