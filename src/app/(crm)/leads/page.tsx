import { UserSquare2 } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { CallsView } from "@/components/calls/calls-view";
import { PageHeader } from "@/components/page-header";
import { AccessDenied, PanelSkeleton } from "@/components/settings/panel";
import { requireUser } from "@/lib/auth/dal";
import { leadsScope, parseCallFilters } from "@/modules/calls/service";
import { getSettings } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Leads" };

/** Leads: every call imported from Xelion, with numbers, results and recordings. */
export default function LeadsPage({ searchParams }: PageProps<"/leads">) {
  return (
    <>
      <PageHeader
        title="Leads"
        description="All calls from Xelion – who called, which clinic number and line, the result and the recording. Recordings play straight from Xelion and are not stored in the CRM."
        icon={UserSquare2}
      />
      <Suspense fallback={<PanelSkeleton rows={8} />}>
        <LeadsSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function LeadsSection({ searchParams }: { searchParams: PageProps<"/leads">["searchParams"] }) {
  const user = await requireUser();
  const scope = leadsScope(user);
  if (!scope) return <AccessDenied />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  return <CallsView user={user} scope={scope} filters={parseCallFilters(sp)} timeZone={settings["general.timezone"]} basePath="/leads" />;
}
