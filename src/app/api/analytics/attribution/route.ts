import { ATTRIBUTION_MISSING } from "@/modules/analytics-api/contract";
import { analyticsEndpoint, methodNotAllowed } from "@/modules/analytics-api/http";
import { attribution } from "@/modules/analytics-api/queries";

/**
 * GET /api/analytics/attribution – incoming calls, bookings and Semble list price per
 * UK day and clinic (read-only, Bearer token). Partial: lead source is "unknown" and
 * invoiced revenue null until call tracking and invoice data exist (listed in meta).
 */
export const GET = analyticsEndpoint("attribution", async (q) => {
  const data = await attribution(q);
  return {
    data,
    empty: data.every((r) => r.incoming === 0),
    message: "Partial data: lead source and invoiced revenue are not tracked yet",
    meta: { status: "partial", missing: ATTRIBUTION_MISSING.map((m) => m.field), missingRequirements: ATTRIBUTION_MISSING },
  };
});

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
