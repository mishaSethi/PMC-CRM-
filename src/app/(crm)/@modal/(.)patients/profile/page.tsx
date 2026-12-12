import { Suspense } from "react";
import { ProfileModal } from "@/components/patients/profile-modal";
import { PatientProfileContent } from "@/components/patients/profile-content";
import { PageLoader } from "@/components/ui/page-loader";

/**
 * Clicking a phone number (or a profile link) in the CRM: the patient profile
 * opens in a popup over the current page. Opening the same address directly
 * (shared link, refresh) shows the full page (patients/profile/page.tsx).
 */
export default function PatientProfilePopup({ searchParams }: PageProps<"/patients/profile">) {
  return (
    <ProfileModal>
      <Suspense fallback={<PageLoader />}>
        <PatientProfileContent searchParams={searchParams} />
      </Suspense>
    </ProfileModal>
  );
}
