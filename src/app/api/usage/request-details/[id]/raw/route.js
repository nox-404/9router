import { NextResponse } from "next/server";
import { getRequestDetailById, getRequestDetailRaw } from "@/lib/usageDb";
import { shouldRedactRequestDetails, PAYLOAD_KEYS } from "@/lib/requestDetailsRedaction";

/**
 * GET /api/usage/request-details/:id/raw?field=request|providerRequest|providerResponse|response
 * Returns the full, untruncated JSON of one payload field.
 */
export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const field = new URL(request.url).searchParams.get("field");

    if (!PAYLOAD_KEYS.includes(field)) {
      return NextResponse.json({ error: `field must be one of ${PAYLOAD_KEYS.join(", ")}` }, { status: 400 });
    }
    if (await shouldRedactRequestDetails()) {
      return NextResponse.json({ error: "Request details are redacted" }, { status: 403 });
    }

    let value;
    const raw = await getRequestDetailRaw(id, field);
    if (raw !== null) {
      value = JSON.parse(raw);
    } else {
      // Not truncated: the stored detail already holds the full value.
      const detail = await getRequestDetailById(id);
      value = detail?.[field];
      if (value === undefined || value?._truncated) {
        return NextResponse.json({ error: "Raw payload not found" }, { status: 404 });
      }
    }

    return new Response(JSON.stringify(value, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[API] Failed to get raw request detail:", error);
    return NextResponse.json({ error: "Failed to fetch raw request detail" }, { status: 500 });
  }
}
