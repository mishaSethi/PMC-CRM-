import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/module-placeholder";

export const metadata: Metadata = { title: "Services" };

export default function Page() {
  return (
    <ModulePlaceholder
      title="Services"
      description="Configurable list of services and the keywords used to detect them in calls."
      planned={[
        "Add and edit services and their keywords without code changes",
        "Review and correct detected service tags",
        "Most requested services report"
      ]}
      dependsOn="Approved transcription and AI providers for automatic detection."
    />
  );
}
