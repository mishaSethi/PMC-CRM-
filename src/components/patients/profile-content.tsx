import { UserRound } from "lucide-react";
import { io } from "next/cache";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { CallDialog } from "@/components/calls/call-dialog";
import { PatientProfileView } from "@/components/patients/patient-profile";
import { DialogLoading } from "@/components/semble/patient-dialog";
import { AccessDenied } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { getDb } from "@/db/client";
import { writeAudit } from "@/modules/audit/service";
import { callsScope } from "@/modules/calls/service";
import { leadsScopeFor } from "@/modules/leads/service";
import { getPatientProfile, PROFILE_PATH, profileTargetFor } from "@/modules/patients/profile";
import { pathWith, textFor } from "@/modules/search-tokens/service";
import { getSettings } from "@/modules/settings/service";

/**
 * The patient profile for ?p=<Semble Patient ID> or ?s=<search code> (a phone
 * number), shared by the profile page and the profile popup that opens over
 * the current page when a phone number is clicked (@modal/(.)patients/profile).
 * ?call=<id> opens a call from the history.
 */

type SearchParams = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function PatientProfileContent({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  // The figures depend on the current time (upcoming, last interaction): render per request.
  await io();
  // Shown to anyone who may see patients, calls or leads; each section follows the user's own access.
  if (!can(user, "semble.read") && !callsScope(user) && !leadsScopeFor(user)) return <AccessDenied />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const timeZone = settings["general.timezone"];
  const p = one(sp.p)?.trim();
  const s = one(sp.s)?.trim();
  const openCall = one(sp.call)?.slice(0, 40);

  let by: { sembleId: string } | { phone: string } | null = null;
  if (p) by = { sembleId: p };
  else if (s) {
    const phone = await textFor(user.id, s);
    if (phone) {
      // One profile per person: a number that belongs to exactly one Semble patient opens that patient.
      const target = await profileTargetFor(user, phone);
      if (target && "sembleId" in target) redirect(pathWith(PROFILE_PATH, { p: target.sembleId, call: openCall }));
      by = { phone };
    }
  }
  const profile = by ? await getPatientProfile(user, by) : null;
  if (!profile) return <ProfileNotFound />;

  await writeAudit(getDb(), {
    actorType: "user",
    actorUserId: user.id,
    action: "patient.profile_viewed",
    entityType: profile.patient ? "semble_patient" : "phone_profile",
    entityId: profile.patient?.sembleId ?? s,
  });

  const base = { p: profile.patient ? profile.patient.sembleId : undefined, s: profile.patient ? undefined : s };
  const callHref = (id: string) => pathWith(PROFILE_PATH, { ...base, call: id });

  return (
    <>
      <PatientProfileView profile={profile} timeZone={timeZone} callHref={callHref} />
      {openCall && (
        <Suspense fallback={<DialogLoading />}>
          <CallDialog callId={openCall} user={user} timeZone={timeZone} closeHref={pathWith(PROFILE_PATH, base)} />
        </Suspense>
      )}
    </>
  );
}

export function ProfileNotFound() {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
        <UserRound className="size-6" aria-hidden />
      </span>
      <h1 className="mt-4 text-lg font-semibold text-slate-900">Profile not found</h1>
      <p className="mt-1 text-sm text-slate-600">
        This patient is not in the CRM&apos;s copy of Semble, the link has expired, or the number is one of the clinic&apos;s own lines. Click the phone number again to open the profile.
      </p>
      <Link href="/calls" className="mt-4 inline-block text-sm font-medium text-brand-700 hover:underline">
        Go to All Calls
      </Link>
    </div>
  );
}
