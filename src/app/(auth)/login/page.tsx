import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/dal";
import { safeRedirectPath } from "@/lib/auth/tokens";
import { getSetupAvailability } from "@/modules/auth/setup";
import { FormSkeleton } from "../form-skeleton";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Sign in</h1>
      <p className="mt-1.5 text-sm text-slate-600">Use your clinic CRM account.</p>
      <div className="mt-8">
        <Suspense fallback={<FormSkeleton fields={2} />}>
          <LoginGate searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

async function LoginGate({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  if (await getCurrentUser()) redirect("/dashboard");
  if ((await getSetupAvailability()).state !== "done") redirect("/setup");
  const { next, reset } = await searchParams;
  return <LoginForm next={safeRedirectPath(Array.isArray(next) ? next[0] : next)} passwordReset={reset === "done"} />;
}
