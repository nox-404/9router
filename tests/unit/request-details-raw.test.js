// Truncated request-details fields keep their full JSON in requestDetailsRaw
// so the dashboard can open the untruncated payload.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const originalDataDir = process.env.DATA_DIR;
const originalRequestLogs = process.env.ENABLE_REQUEST_LOGS;
let tempDir;
let db;

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-request-raw-"));
  process.env.DATA_DIR = tempDir;
  delete process.env.ENABLE_REQUEST_LOGS;
  vi.resetModules();
  db = await import("@/lib/db/index.js");
  await db.initDb();
  // 1 KB field limit, flush on every save, keep 2 records.
  await db.updateSettings({
    enableObservability: true,
    observabilityMaxJsonSize: 1,
    observabilityBatchSize: 1,
    observabilityMaxRecords: 2,
  });
});

afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
  if (originalRequestLogs !== undefined) process.env.ENABLE_REQUEST_LOGS = originalRequestLogs;
});

async function saveAndWait(detail) {
  await db.saveRequestDetail(detail);
  await vi.waitFor(async () => expect(await db.getRequestDetailById(detail.id)).not.toBeNull());
}

describe("request details raw payloads", () => {
  const big = { messages: [{ role: "user", content: "x".repeat(4000) }] };

  it("stores the full JSON of truncated fields only", async () => {
    await saveAndWait({ id: "r1", model: "m", request: big, response: { content: "short" } });

    const detail = await db.getRequestDetailById("r1");
    expect(detail.request._truncated).toBe(true);
    expect(detail.response).toEqual({ content: "short" });

    expect(JSON.parse(await db.getRequestDetailRaw("r1", "request"))).toEqual(big);
    expect(await db.getRequestDetailRaw("r1", "response")).toBeNull();
    expect(await db.getRequestDetailRaw("r1", "nope")).toBeNull();
  });

  it("prunes raw payloads together with their request details", async () => {
    await saveAndWait({ id: "r2", model: "m", timestamp: "2099-01-01T00:00:00.000Z", request: big });
    await saveAndWait({ id: "r3", model: "m", timestamp: "2099-01-02T00:00:00.000Z", request: big });

    await vi.waitFor(async () => expect(await db.getRequestDetailById("r1")).toBeNull());
    expect(await db.getRequestDetailRaw("r1", "request")).toBeNull();
    expect(JSON.parse(await db.getRequestDetailRaw("r3", "request"))).toEqual(big);
  });
});
