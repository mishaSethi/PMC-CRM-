import { LockKeyhole, ShieldCheck } from "lucide-react";
import Image from "next/image";

/** Layout for the sign-in and first-run screens: brand panel + form panel. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="relative hidden w-[44%] max-w-xl flex-col justify-between overflow-hidden bg-slate-900 p-10 dark:bg-[#0b0f1a] dark:ring-1 dark:ring-slate-200 text-white lg:flex">
        <div className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full bg-brand-500/10" aria-hidden />
        <div className="pointer-events-none absolute -bottom-32 -left-16 size-96 rounded-full bg-brand-400/5" aria-hidden />
        <div aria-hidden />
        <div className="relative">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">
            Every call, lead and booking
            <br />
            <span className="text-brand-300">in one secure place.</span>
          </h2>
          <ul className="mt-8 space-y-3 text-sm text-slate-300">
            <li className="flex items-center gap-3">
              <ShieldCheck className="size-4 text-brand-300" aria-hidden /> Access limited by role
            </li>
            <li className="flex items-center gap-3">
              <LockKeyhole className="size-4 text-brand-300" aria-hidden /> Every sign-in and change is audited
            </li>
          </ul>
        </div>
        <p className="relative text-xs text-slate-500">For authorised clinic staff only.</p>
      </aside>

      <main className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-10">
            <Image src="/brand/pmc-logo-transparent.png" alt="Private Medical Clinic" width={1899} height={376} unoptimized priority className="h-auto w-[200px] dark:hidden" />
            <Image src="/brand/pmc-logo-dark.png" alt="Private Medical Clinic" width={1899} height={376} unoptimized className="hidden h-auto w-[200px] dark:block" />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
