import type { Metadata } from "next";
import { Suspense } from "react";
import { PatientProfileContent } from "@/components/patients/profile-content";
import { PageLoader } from "@/components/ui/page-loader";

export const metadata: Metadata = { title: "Patient profile" };

/**
 * Patient profile as a full page: opened from a shared link or on refresh.
 * Clicking a phone number in the CRM opens the same profile in a popup over
 * the current page instead (@modal/(.)patients/profile). See
 * components/patients/profile-content.
 */
export default function PatientProfilePage({ searchParams }: PageProps<"/patients/profile">) {
  return (
    <Suspense fallback={<PageLoader />}>
      <PatientProfileContent searchParams={searchParams} />
    </Suspense>
  );
}
