import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/module-placeholder";

export const metadata: Metadata = { title: "Competitors" };

export default function Page() {
  return (
    <ModulePlaceholder
      title="Competitors"
      description="Configurable competitor list and competitor mentions found in calls."
      planned={[
        "Add and edit competitors and aliases",
        "Mentions with short context, linked to leads and calls",
        "Most mentioned competitors report"
      ]}
      dependsOn="Approved transcription and AI providers for automatic detection."
    />
  );
}
