import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/module-placeholder";

export const metadata: Metadata = { title: "Normal Missed Opportunities" };

export default function Page() {
  return (
    <ModulePlaceholder
      title="Normal Missed Opportunities"
      description="Interested callers who did not proceed."
      planned={[
        "Customer and call details, service of interest, reason for not booking, summary",
        "Assigned user, follow-up status, notes and final outcome",
        "Move an opportunity to Priority"
      ]}
    />
  );
}
