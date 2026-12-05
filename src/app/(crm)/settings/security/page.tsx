import clsx from "clsx";
import { LogOut, Monitor, Smartphone } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsPanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { buttonClass } from "@/components/ui/styles";
import { requireUser } from "@/lib/auth/dal";
import { MAX_FAILED_LOGINS, LOCKOUT_MINUTES, SESSION_IDLE_TIMEOUT_SECONDS, SESSION_MAX_AGE_SECONDS } from "@/lib/auth/tokens";
import { formatDateTime } from "@/lib/format";
import { revokeOtherSessionsAction, revokeSessionAction } from "@/modules/account/actions";
import { describeDevice, listActiveSessions, recentSecurityActivity } from "@/modules/account/service";
import { getSettings } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Security" };

const ACTIVITY_LABELS: Record<string, string> = {
  "auth.login": "Signed in",
  "auth.logout": "Signed out",
  "auth.login_failed": "Failed sign-in attempt",
  "auth.session_revoked": "Signed out another device",
  "auth.other_sessions_revoked": "Signed out all other devices",
  "user.password_changed": "Password changed",
  "user.password_change_failed": "Wrong current password entered",
};

export default function SecurityPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={4} />}>
      <SecuritySection />
    </Suspense>
  );
}

async function SecuritySection() {
  const user = await requireUser();
  const [sessions, activity, settings] = await Promise.all([
    listActiveSessions(user.id),
    recentSecurityActivity(user.id),
    getSettings(),
  ]);
  const tz = settings["general.timezone"];
  const others = sessions.filter((s) => s.id !== user.sessionId).length;

  return (
    <>
      <SettingsPanel
        title="Signed-in devices"
        description={`Sessions end after ${SESSION_IDLE_TIMEOUT_SECONDS / 3600} hours without activity, and always after ${SESSION_MAX_AGE_SECONDS / 3600} hours.`}
        footer={
          others > 0 ? (
            <form action={revokeOtherSessionsAction}>
              <button type="submit" className={buttonClass("danger")}>
                <LogOut className="size-4" aria-hidden /> Sign out all other devices
              </button>
            </form>
          ) : undefined
        }
      >
        <ul className="divide-y divide-slate-100">
          {sessions.map((s) => {
            const current = s.id === user.sessionId;
            const mobile = /Mobile|Android|iPhone/.test(s.userAgent ?? "");
            const Icon = mobile ? Smartphone : Monitor;
            return (
              <li key={s.id} className="flex items-center gap-4 py-3 first:pt-0 last:pb-0">
                <span className={clsx("flex size-10 shrink-0 items-center justify-center rounded-xl", current ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-500")}>
                  <Icon className="size-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                    {describeDevice(s.userAgent)}
                    {current && (
                      <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700 ring-1 ring-inset ring-brand-200">
                        This device
                      </span>
                    )}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    {s.ipAddress ? `${s.ipAddress} · ` : ""}Signed in {formatDateTime(s.createdAt, tz)} · Last active {formatDateTime(s.lastSeenAt, tz)}
                  </p>
                </div>
                {!current && (
                  <form action={revokeSessionAction}>
                    <input type="hidden" name="sessionId" value={s.id} />
                    <button type="submit" className="rounded-lg px-3 py-1.5 text-sm font-medium text-rose-700 transition hover:bg-rose-50">
                      Sign out
                    </button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </SettingsPanel>

      <SettingsPanel title="Two-step sign-in" description="A code from an authenticator app in addition to your password.">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 text-sm text-slate-700">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
              <span className="size-1.5 rounded-full bg-slate-400" aria-hidden /> Not available yet
            </span>
            Two-step sign-in is being built next and will be required for all accounts.
          </p>
        </div>
        <p className="mt-4 text-xs text-slate-500">
          Accounts are locked for {LOCKOUT_MINUTES} minutes after {MAX_FAILED_LOGINS} wrong passwords in a row.
        </p>
      </SettingsPanel>

      <SettingsPanel title="Recent security activity" description="From the audit log. Contact an administrator if you don't recognise something.">
        {activity.length === 0 ? (
          <p className="text-sm text-slate-500">No activity recorded yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {activity.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2.5 text-sm first:pt-0 last:pb-0">
                <span className={clsx("font-medium", a.action.includes("failed") ? "text-rose-700" : "text-slate-800")}>
                  {ACTIVITY_LABELS[a.action] ?? a.action}
                </span>
                <span className="text-xs text-slate-500">
                  {describeDevice(a.userAgent)}
                  {a.ipAddress ? ` · ${a.ipAddress}` : ""} · {formatDateTime(a.occurredAt, tz)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SettingsPanel>
    </>
  );
}
