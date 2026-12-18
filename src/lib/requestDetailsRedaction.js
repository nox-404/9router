import { getSettings } from "@/lib/localDb";

export const PAYLOAD_KEYS = ["request", "providerRequest", "providerResponse", "response"];

// REDACT_REQUEST_DETAILS env overrides the dashboard setting (default: redact).
export async function shouldRedactRequestDetails() {
  const env = process.env.REDACT_REQUEST_DETAILS;
  if (env !== undefined) return env.toLowerCase() !== "false";
  const settings = await getSettings();
  return settings.redactRequestDetails !== false;
}

// Redact conversation payloads: the stored details include full request
// bodies (user prompts, tool calls) and provider responses. Returning them
// wholesale lets any dashboard-authenticated user (or, if requireLogin is
// disabled, anyone) read every user's conversation history. Keep the
// metadata (model, tokens, latency, status) but drop message content.
export function redactDetails(details) {
  return (details || []).map((d) => {
    const redacted = { ...d };
    for (const key of PAYLOAD_KEYS) {
      if (redacted[key] !== undefined) {
        redacted[key] = { redacted: true };
      }
    }
    return redacted;
  });
}
