import { Suspense } from "react";
import { SettingsHeader, SettingsHeaderSkeleton } from "@/components/settings/settings-header";

/**
 * Settings area. /settings is the home page with one card per group; every
 * other page shows its own title with a link back there. The header reads the
 * URL, so it sits behind Suspense for pages with an id in the path.
 */
export default function SettingsLayout({ children }: LayoutProps<"/settings">) {
  return (
    <>
      <Suspense fallback={<SettingsHeaderSkeleton />}>
        <SettingsHeader />
      </Suspense>
      <div className="min-w-0 space-y-10">{children}</div>
    </>
  );
}
