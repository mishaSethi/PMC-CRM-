import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/module-placeholder";

export const metadata: Metadata = { title: "Lead Source" };

export default function Page() {
  return (
    <ModulePlaceholder
      title="Lead Source"
      description="Where each enquiry came from: advertising, organic, direct or other configurable sources."
      planned={[
        "Configurable lead sources",
        "Source stored against leads and calls",
        "Source-wise conversion report"
      ]}
    />
  );
}
