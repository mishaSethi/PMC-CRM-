import { Suspense } from "react";
import { HeaderActions, HeaderActionsSkeleton } from "@/components/layout/header-actions";
import { NavigationLoader } from "@/components/layout/navigation-loader";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { ClickToCallSetup } from "@/components/calls/click-to-call-setup";

export default function CrmLayout({ children, modal }: { children: React.ReactNode; /** Popup routes (@modal), e.g. the patient profile opened from a phone number. */ modal: React.ReactNode }) {
  return (
    <div className="min-h-screen lg:flex">
      <Sidebar />
      <div className="min-w-0 flex-1">
        <Topbar
          actions={
            <Suspense fallback={<HeaderActionsSkeleton />}>
              <HeaderActions />
            </Suspense>
          }
        />
        <main className="mx-auto w-full max-w-[1920px] px-4 py-6 sm:px-6 lg:px-8">{children}</main>
        {modal}
        {/* Spinner in the centre of the page while moving between pages or applying filters. */}
        <Suspense fallback={null}>
          <NavigationLoader />
        </Suspense>
        {/* "Call this number?" popup for every phone number in the CRM. */}
        <Suspense fallback={null}>
          <ClickToCallSetup />
        </Suspense>
      </div>
    </div>
  );
}
