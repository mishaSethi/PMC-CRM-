import { z } from "zod";
import { getDb } from "@/db/client";
import { ProcessorNotApprovedError } from "@/integrations/processor-gate";
import { XelionError } from "@/integrations/xelion/client";
import { getCurrentUser } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/session";
import { writeAudit } from "@/modules/audit/service";
import { getCallForUser, markRecordingMissing } from "@/modules/calls/service";
import { webXelionClient } from "@/modules/xelion/web-client";

/**
 * Plays a call recording by streaming it from Xelion to the browser.
 * The audio passes through memory only: it is never saved by the CRM, and the
 * browser is told not to cache it. Each play is written to the audit log.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/calls/[id]/recording">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });

  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return new Response("Not found", { status: 404 });

  const call = await getCallForUser(user, id);
  if (!call) return new Response("Not found", { status: 404 });
  if (!call.recordingAvailable) return new Response("This call has no recording in Xelion.", { status: 404 });

  const range = request.headers.get("range");
  let upstream: Response;
  try {
    upstream = await webXelionClient().fetchAudio(call.xelionOid, range);
  } catch (err) {
    if (err instanceof ProcessorNotApprovedError) return new Response("Xelion is switched off or not approved.", { status: 503 });
    if (err instanceof XelionError && err.kind === "not_found") {
      await markRecordingMissing(call.id);
      return new Response("Xelion has no recording for this call.", { status: 404 });
    }
    console.error("[recording] Xelion error:", err instanceof Error ? err.message : err);
    return new Response("Could not load the recording from Xelion. Please try again.", { status: 502 });
  }

  // Audit only the first request of a play (browsers send follow-up range requests while seeking).
  if (!range || /^bytes=0-/.test(range)) {
    await writeAudit(getDb(), {
      actorType: "user",
      actorUserId: user.id,
      action: "call.recording_played",
      entityType: "call",
      entityId: call.id,
      ...(await getRequestMeta()),
    });
  }

  const headers = new Headers({
    "Content-Type": upstream.headers.get("content-type")?.split(";")[0] === "audio/x-mp3" ? "audio/mpeg" : (upstream.headers.get("content-type") ?? "audio/mpeg"),
    "Content-Disposition": "inline",
    "Cache-Control": "no-store, private",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'",
  });
  for (const h of ["content-length", "content-range", "accept-ranges"]) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(upstream.body, { status: upstream.status === 206 ? 206 : 200, headers });
}
