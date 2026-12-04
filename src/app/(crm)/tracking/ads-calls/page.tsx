import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/module-placeholder";

export const metadata: Metadata = { title: "Ads Calls" };

export default function Page() {
  return (
    <ModulePlaceholder
      title="Ads Calls"
      description="Calls received through advertising numbers, mapped to campaigns."
      planned={[
        "Multiple advertising numbers, each mapped to campaigns over date ranges",
        "Attribution only from the actual receiving number – unknown when the metadata is missing",
        "Advertising vs organic comparison"
      ]}
      dependsOn="Xelion call metadata that includes the dialled number (to be confirmed for forwarded calls)."
    />
  );
}
