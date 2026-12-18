import { analyticsEndpoint, methodNotAllowed } from "@/modules/analytics-api/http";
import { dailyCalls } from "@/modules/analytics-api/queries";

/** GET /api/analytics/calls/daily – calls per UK day and clinic (read-only, Bearer token). */
export const GET = analyticsEndpoint("calls/daily", async (q) => {
  const data = await dailyCalls(q);
  return { data, empty: data.every((r) => r.total === 0) };
});

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
