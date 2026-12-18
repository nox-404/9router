"use client";

import { cn } from "@/shared/utils/cn";
import Badge from "@/shared/components/Badge";
import { summarizeTiming, PHASE_LABELS } from "open-sse/utils/requestTiming.js";

// Fills by what the time is spent on; every row is also labeled with its name
// and duration, so color is never the only cue.
const FILL = {
  local: "bg-[#8a8984] dark:bg-[#8f8e88]",
  retry: "bg-[repeating-linear-gradient(45deg,#8a8984_0_3px,transparent_3px_6px)] dark:bg-[repeating-linear-gradient(45deg,#8f8e88_0_3px,transparent_3px_6px)]",
  upstream: "bg-[#2a78d6] dark:bg-[#3987e5]",
  generation: "bg-[#1baf7a] dark:bg-[#199e70]",
  queue: "bg-[#eb6834] dark:bg-[#d95926]",
};

const PHASE_FILL = {
  pre: FILL.local,
  retries: FILL.retry,
  headers: FILL.upstream,
  body: FILL.upstream,
  firstToken: FILL.upstream,
  generation: FILL.generation,
  post: FILL.local,
};

const PHASE_HINTS = {
  pre: "Auth, routing, translation and token savers before the upstream call",
  retries: "Earlier failed attempts and upstream retries",
  headers: "Upstream call sent until response headers arrived (some upstreams hold headers until the first token)",
  body: "Reading the full upstream response body",
  firstToken: "Response headers until the first streamed token (queue + prefill)",
  generation: "First token until the last upstream byte",
  post: "Last upstream byte until the response was finished",
};

function fmtMs(ms) {
  if (ms >= 10000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms).toLocaleString()}ms`;
}

function Row({ label, hint, start, duration, total, segments, indent = false }) {
  const pct = (v) => `${(Math.max(0, v) / total) * 100}%`;
  return (
    <div className="grid grid-cols-[8.5rem_1fr_4.5rem] items-center gap-3 text-xs" title={hint}>
      <span className={cn("truncate text-text-muted", indent && "pl-3")}>{label}</span>
      <div className="relative h-3 rounded-full bg-black/[0.04] dark:bg-white/[0.06]">
        <div className="absolute inset-y-0 flex gap-[2px]" style={{ left: pct(start), width: pct(duration), minWidth: 4 }}>
          {segments.map((s) => (
            <div key={s.key} className={cn("h-full rounded-[4px] min-w-[2px]", s.fill)} style={{ flexGrow: Math.max(s.value, 1) }} />
          ))}
        </div>
      </div>
      <span className="text-right font-mono text-text-main">{fmtMs(duration)}</span>
    </div>
  );
}

export default function RequestTimeline({ timing }) {
  const summary = summarizeTiming(timing);
  if (!summary?.total) return null;

  const { total, phases } = summary;
  const rows = [];
  let offset = 0;
  for (const [key, value] of Object.entries(phases)) {
    rows.push({ key, label: PHASE_LABELS[key], hint: PHASE_HINTS[key], start: offset, duration: value, segments: [{ key, value, fill: PHASE_FILL[key] }] });
    offset += value;
  }

  // Estimated split of upstream time to first token, which starts when the last
  // upstream call was sent (after 9router work and retries).
  const estimate = timing.estimate;
  if (estimate && summary.upstreamTtft != null) {
    const sentAt = (phases.pre || 0) + (phases.retries || 0);
    const at = rows.findIndex((r) => r.key === "firstToken");
    rows.splice(at + 1, 0, {
      key: "estimate",
      label: "Queue / prefill (est.)",
      hint: `Estimated queue ${fmtMs(estimate.queueMs)} then prefill ${fmtMs(estimate.prefillMs)}`,
      indent: true,
      start: sentAt,
      duration: summary.upstreamTtft,
      segments: [
        { key: "queue", value: estimate.queueMs, fill: FILL.queue },
        { key: "prefill", value: estimate.prefillMs, fill: FILL.upstream },
      ].filter((s) => s.value > 0),
    });
  }

  return (
    <div className="rounded-lg border border-black/5 p-4 dark:border-white/5">
      <div className="mb-3 flex items-center gap-2">
        <span className="material-symbols-outlined text-[18px] text-text-muted">schedule</span>
        <span className="text-sm font-semibold text-text-main">Timeline</span>
        <span className="font-mono text-xs text-text-muted">{fmtMs(total)}</span>
        {summary.attempts > 1 && <Badge size="sm" variant="warning">{summary.attempts} attempts</Badge>}
      </div>

      <div className="space-y-1.5">
        {rows.map(({ key, ...row }) => <Row key={key} total={total} {...row} />)}
      </div>

      {estimate && (
        <p className="mt-3 text-xs text-text-muted">
          Queue <span className="font-mono text-text-main">~{fmtMs(estimate.queueMs)}</span>
          {" · "}prefill <span className="font-mono text-text-main">~{fmtMs(estimate.prefillMs)}</span>
          {" — "}estimated from {estimate.samples} recent requests to this model
          {estimate.prefillTokPerSec ? ` (prefill ~${estimate.prefillTokPerSec.toLocaleString()} tok/s, floor ${fmtMs(estimate.baseMs)})` : ""}.
          The upstream doesn&apos;t report queue time.
        </p>
      )}

      {summary.attempts > 1 && (
        <div className="mt-3 space-y-1 border-t border-black/5 pt-3 text-xs dark:border-white/5">
          {timing.attempts.map((a, i) => (
            <div key={i} className="flex items-center gap-2 text-text-muted">
              <span className="font-mono">#{i + 1}</span>
              <span className="truncate text-text-main">{a.model}</span>
              <span className="font-mono">{a.status ?? "—"}</span>
              {a.fetches?.length > 1 && <span>{a.fetches.length} upstream calls</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
