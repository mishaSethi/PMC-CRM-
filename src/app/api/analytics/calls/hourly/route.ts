import { analyticsEndpoint, methodNotAllowed } from "@/modules/analytics-api/http";
import { hourlyCalls } from "@/modules/analytics-api/queries";

/** GET /api/analytics/calls/hourly – incoming calls by UK weekday and hour, per clinic (read-only, Bearer token). */
export const GET = analyticsEndpoint("calls/hourly", async (q) => {
  const data = await hourlyCalls(q);
  return { data, empty: data.every((r) => r.incoming === 0) };
});

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
