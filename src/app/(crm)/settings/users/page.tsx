import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { AccessDenied, SettingsPanelSkeleton, SettingsPanel } from "@/components/settings/panel";
import { can, requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { ukNumber } from "@/lib/phone";
import { pathWith, tokensFor } from "@/modules/search-tokens/service";
import { getSettings } from "@/modules/settings/service";
import { listClinicNumbers, listCrmUsers, listPhoneLines, listXelionUsers } from "@/modules/xelion-directory/service";
import { LinkXelionUserForm } from "./link-form";

export const metadata: Metadata = { title: "User Management" };

export default function UserManagementPage() {
  return (
    <Suspense fallback={<SettingsPanelSkeleton rows={10} />}>
      <Directory />
    </Suspense>
  );
}

const num = (v: number) => v.toLocaleString("en-GB");

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="-mx-6 -my-5 overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={i === 0 ? "px-6 py-3" : "px-4 py-3"}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  );
}

const td = "px-4 py-3 tabular-nums text-slate-700";

async function Directory() {
  const user = await requireUser();
  if (!can(user, "users.read") && !can(user, "users.manage")) return <AccessDenied />;
  const canManage = can(user, "users.manage");
  const [xelionUsers, lines, numbers, crmUsers, settings] = await Promise.all([
    listXelionUsers(),
    listPhoneLines(),
    listClinicNumbers(),
    canManage ? listCrmUsers() : Promise.resolve([]),
    getSettings(),
  ]);
  const tz = settings["general.timezone"];
  // Names and numbers open their calls, searched by code so they are not in the URL.
  const codes = await tokensFor(user.id, [...xelionUsers.map((u) => u.name), ...numbers.map((c) => c.number)]);
  const callsFor = (text: string | null) => pathWith("/calls/analysis", { period: "all", s: codes.get((text ?? "").trim().slice(0, 100)) });

  return (
    <div className="space-y-6">
      <SettingsPanel
        title={`Staff who answer and make calls (${xelionUsers.length})`}
        description="Xelion user accounts found on calls. Link each one to a CRM user so their calls and leads are assigned to them."
      >
        <Table head={["Xelion user", "Xelion ID", "Lines used", "Answered", "Outgoing", "Recordings", "Last call", "CRM user"]}>
          {xelionUsers.map((u) => (
            <tr key={u.ref} className="align-top">
              <td className="px-6 py-3">
                <Link href={callsFor(u.name)} className="font-medium text-slate-900 hover:text-brand-700">
                  {u.name ?? <span className="text-slate-500">(no name in Xelion)</span>}
                </Link>
              </td>
              <td className="whitespace-nowrap px-4 py-3 font-mono text-xs tabular-nums text-slate-700">{u.ref}</td>
              <td className="px-4 py-3 text-slate-700">{u.lines.join(", ") || "—"}</td>
              <td className={td}>{num(u.answered)}</td>
              <td className={td}>{num(u.outgoing)}</td>
              <td className={td}>{num(u.withRecording)}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-700">{formatDateTime(u.lastCallAt, tz)}</td>
              <td className="px-4 py-3">
                {canManage ? (
                  <LinkXelionUserForm xelionUserRef={u.ref} xelionUserName={u.name} currentUserId={u.crmUserId} crmUsers={crmUsers} />
                ) : (
                  <span className="text-slate-700">{u.crmUserName ?? "Not linked"}</span>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </SettingsPanel>

      <SettingsPanel title={`Phone lines and locations (${lines.length})`} description="The Xelion lines calls are routed through.">
        <Table head={["Line", "Incoming", "Answered", "Missed", "Voicemail", "Outgoing", "Staff", "Last call"]}>
          {lines.map((l) => (
            <tr key={l.name}>
              <td className="px-6 py-3">
                <Link href={`/leads?period=all&line=${encodeURIComponent(l.name ?? "")}`} className="font-medium text-slate-900 hover:text-brand-700">
                  {l.name}
                </Link>
              </td>
              <td className={td}>{num(l.incoming)}</td>
              <td className={td}>{num(l.answered)}</td>
              <td className={td}>{num(l.missed)}</td>
              <td className={td}>{num(l.voicemail)}</td>
              <td className={td}>{num(l.outgoing)}</td>
              <td className={td}>{num(l.staff)}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-700">{formatDateTime(l.lastCallAt, tz)}</td>
            </tr>
          ))}
        </Table>
      </SettingsPanel>

      <SettingsPanel
        title={`Clinic numbers – caller ID (${numbers.length})`}
        description="Numbers patients call (received) and numbers shown to patients when staff call out (sent)."
      >
        <Table head={["Number", "Line / location", "Calls received", "Missed", "Calls sent", "Last used"]}>
          {numbers.map((c) => (
            <tr key={c.number}>
              <td className="px-6 py-3">
                <Link href={callsFor(c.number)} className="font-medium tabular-nums text-slate-900 hover:text-brand-700" title={c.number}>
                  {ukNumber(c.number)}
                </Link>
              </td>
              <td className="px-4 py-3 text-slate-700">{c.lines.join(", ") || "—"}</td>
              <td className={td}>{num(c.received)}</td>
              <td className={td}>{num(c.missed)}</td>
              <td className={td}>{num(c.sent)}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-700">{formatDateTime(c.lastUsedAt, tz)}</td>
            </tr>
          ))}
        </Table>
      </SettingsPanel>
    </div>
  );
}
