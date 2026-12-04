import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSetupAvailability } from "@/modules/auth/setup";
import { FormSkeleton } from "../form-skeleton";
import { SetupForm } from "./setup-form";

export const metadata: Metadata = { title: "First-time setup" };

export default function SetupPage() {
  return (
    <>
      <p className="text-xs font-semibold uppercase tracking-wider text-brand-700">First-time setup</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Create the Super Admin account</h1>
      <p className="mt-1.5 text-sm text-slate-600">
        This page works only once, while the CRM has no accounts. Further users are added from User Management.
      </p>
      <div className="mt-8">
        <Suspense fallback={<FormSkeleton fields={4} />}>
          <SetupGate />
        </Suspense>
      </div>
    </>
  );
}

async function SetupGate() {
  const availability = await getSetupAvailability();
  if (availability.state === "done") redirect("/login");
  if (availability.state === "blocked") {
    return (
      <p role="alert" className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
        {availability.reason}
      </p>
    );
  }
  return <SetupForm tokenRequired={availability.tokenRequired} />;
}
