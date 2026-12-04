import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/module-placeholder";

export const metadata: Metadata = { title: "Priority Missed Opportunities" };

export default function Page() {
  return (
    <ModulePlaceholder
      title="Priority Missed Opportunities"
      description="Non-converted enquiries with a strong chance of conversion."
      planned={[
        "Reason not booked, objections, AI-estimated conversion probability (an estimate, not a prediction) with explanation",
        "High / Medium / Low priority, assignment, follow-up dates and reminders",
        "Track whether the opportunity eventually converted"
      ]}
      dependsOn="Approved AI provider for probability estimates. Manual entry works without it."
    />
  );
}
