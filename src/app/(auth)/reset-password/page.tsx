import { ArrowLeft, CircleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getDb } from "@/db/client";
import { buttonClass } from "@/components/ui/styles";
import { findResetTarget } from "@/modules/auth/password-reset";
import { FormSkeleton } from "../form-skeleton";
import { ResetPasswordForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer" };

export default function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  return (
    <>
      <Suspense fallback={<FormSkeleton fields={2} />}>
        <ResetGate searchParams={searchParams} />
      </Suspense>
      <p className="mt-8 text-center text-sm">
        <Link href="/login" className="inline-flex items-center gap-1.5 font-medium text-brand-700 hover:text-brand-800">
          <ArrowLeft className="size-4" aria-hidden /> Back to sign in
        </Link>
      </p>
    </>
  );
}

async function ResetGate({ searchParams }: { searchParams: PageProps<"/reset-password">["searchParams"] }) {
  const { token } = await searchParams;
  const value = Array.isArray(token) ? token[0] : token;
  const target = await findResetTarget(getDb(), value);

  if (!target) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Link expired</h1>
        <p role="alert" className="mt-6 flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-800 ring-1 ring-inset ring-rose-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          This reset link has expired or has already been used. Links work once, for a short time.
        </p>
        <Link href="/forgot-password" className={buttonClass("primary") + " mt-6 w-full"}>
          Ask for a new link
        </Link>
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Choose a new password</h1>
      <p className="mt-1.5 text-sm text-slate-600">
        For <span className="font-medium text-slate-800">{target.email}</span>. You will be signed out on every device.
      </p>
      <div className="mt-8">
        <ResetPasswordForm token={value!} email={target.email} />
      </div>
    </>
  );
}
