import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";
import { mailConfigured } from "@/lib/mail";
import { FormSkeleton } from "../form-skeleton";
import { ForgotPasswordForm } from "./forgot-form";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Forgot your password?</h1>
      <p className="mt-1.5 text-sm text-slate-600">Enter the email address of your CRM account and we will send you a link to choose a new password.</p>
      <div className="mt-8">
        <Suspense fallback={<FormSkeleton fields={1} />}>
          <ForgotGate />
        </Suspense>
      </div>
      <p className="mt-8 text-center text-sm">
        <Link href="/login" className="inline-flex items-center gap-1.5 font-medium text-brand-700 hover:text-brand-800">
          <ArrowLeft className="size-4" aria-hidden /> Back to sign in
        </Link>
      </p>
    </>
  );
}

async function ForgotGate() {
  // Read at request time: whether email is set up comes from the server's environment.
  await connection();
  if (!mailConfigured()) {
    return (
      <p role="status" className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
        Password reset by email is not set up yet. Ask a CRM administrator to reset your password.
      </p>
    );
  }
  return <ForgotPasswordForm />;
}
