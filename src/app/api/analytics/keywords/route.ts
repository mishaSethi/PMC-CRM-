import { parseKeywordKind } from "@/modules/analytics-api/contract";
import { analyticsEndpoint, apiError, methodNotAllowed } from "@/modules/analytics-api/http";
import { keywordCounts } from "@/modules/analytics-api/queries";

/** GET /api/analytics/keywords – services and competitors mentioned on calls (read-only, Bearer token). */
export const GET = analyticsEndpoint("keywords", async (q, params) => {
  const kind = parseKeywordKind(params);
  if (!kind.ok) return apiError(400, kind.message);
  const { rows, callsChecked, callsWaiting } = await keywordCounts(q, kind.kind);
  return { data: rows, empty: rows.length === 0, meta: { kind: kind.kind ?? "all", callsChecked, callsWaiting } };
});

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
