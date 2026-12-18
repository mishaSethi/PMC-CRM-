import { analyticsEndpoint, methodNotAllowed } from "@/modules/analytics-api/http";
import { opportunities } from "@/modules/analytics-api/queries";

/** GET /api/analytics/opportunities – missed sales opportunities by priority and reason (read-only, Bearer token). */
export const GET = analyticsEndpoint("opportunities", async (q) => {
  const { totals, reasons, analysedFrom } = await opportunities(q);
  return { data: { totals, reasons }, empty: totals.every((t) => t.total === 0) && reasons.length === 0, meta: { analysedFrom } };
});

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
