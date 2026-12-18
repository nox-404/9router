import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const settings = { redactRequestDetails: undefined };
vi.mock("@/lib/localDb", () => ({ getSettings: async () => settings }));

const { redactDetails, shouldRedactRequestDetails } = await import("../../src/lib/requestDetailsRedaction.js");

describe("request-details redaction", () => {
  it("removes conversation payloads but keeps metadata", () => {
    const details = [{
      id: "abc",
      provider: "opencode",
      model: "deepseek-v4-flash-free",
      timestamp: "2026-08-05T00:00:00Z",
      status: "success",
      tokens: { prompt_tokens: 10, completion_tokens: 5 },
      request: { messages: [{ role: "user", content: "secret prompt" }] },
      providerRequest: { messages: [{ role: "user", content: "secret prompt" }] },
      providerResponse: { choices: [{ message: { content: "secret answer" } }] },
      response: { content: "secret answer" },
    }];
    const out = redactDetails(details)[0];
    expect(out.id).toBe("abc");
    expect(out.provider).toBe("opencode");
    expect(out.model).toBe("deepseek-v4-flash-free");
    expect(out.tokens).toEqual({ prompt_tokens: 10, completion_tokens: 5 });
    expect(out.request).toEqual({ redacted: true });
    expect(out.providerRequest).toEqual({ redacted: true });
    expect(out.providerResponse).toEqual({ redacted: true });
    expect(out.response).toEqual({ redacted: true });
  });

  it("handles empty details", () => {
    expect(redactDetails([])).toEqual([]);
    expect(redactDetails(null)).toEqual([]);
  });

  it("keeps non-sensitive fields untouched", () => {
    const details = [{ id: "x", status: "error", latency: { total: 100 } }];
    const out = redactDetails(details)[0];
    expect(out.id).toBe("x");
    expect(out.status).toBe("error");
    expect(out.latency).toEqual({ total: 100 });
  });
});

describe("shouldRedactRequestDetails", () => {
  const originalEnv = process.env.REDACT_REQUEST_DETAILS;

  beforeEach(() => {
    delete process.env.REDACT_REQUEST_DETAILS;
    settings.redactRequestDetails = undefined;
  });

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.REDACT_REQUEST_DETAILS;
    else process.env.REDACT_REQUEST_DETAILS = originalEnv;
  });

  it("redacts by default", async () => {
    expect(await shouldRedactRequestDetails()).toBe(true);
  });

  it("follows the dashboard setting", async () => {
    settings.redactRequestDetails = false;
    expect(await shouldRedactRequestDetails()).toBe(false);
    settings.redactRequestDetails = true;
    expect(await shouldRedactRequestDetails()).toBe(true);
  });

  it("lets the env var override the setting", async () => {
    settings.redactRequestDetails = true;
    process.env.REDACT_REQUEST_DETAILS = "false";
    expect(await shouldRedactRequestDetails()).toBe(false);
    settings.redactRequestDetails = false;
    process.env.REDACT_REQUEST_DETAILS = "true";
    expect(await shouldRedactRequestDetails()).toBe(true);
  });
});
