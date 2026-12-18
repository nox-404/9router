import { describe, it, expect } from "vitest";
import { adjustMaxTokens } from "../../open-sse/translator/formats/maxTokens.js";
import { DEFAULT_MAX_TOKENS } from "../../open-sse/config/runtimeConfig.js";

const tools = [{ type: "function", function: { name: "get_weather", parameters: {} } }];

describe("adjustMaxTokens with tools", () => {
  it("keeps the client's max_tokens when tools are present", () => {
    expect(adjustMaxTokens({ max_tokens: 8192, tools })).toBe(8192);
  });

  it("falls back to the default when max_tokens is missing", () => {
    expect(adjustMaxTokens({ tools })).toBe(DEFAULT_MAX_TOKENS);
  });

  it("still clamps to the ceiling", () => {
    expect(adjustMaxTokens({ max_tokens: 200000, tools }, 64000)).toBe(64000);
  });

  it("still keeps max_tokens above the thinking budget", () => {
    expect(adjustMaxTokens({ max_tokens: 4096, tools, thinking: { budget_tokens: 8000 } })).toBe(9024);
  });
});
