import { redirect } from "next/navigation";
import { getCurrentUser, toUserView } from "@/lib/auth/dal";
import { SettingsLink } from "./settings-link";
import { UserMenu } from "./user-menu";

/** Settings icon + profile avatar for the header, filled from the signed-in user's session. */
export async function HeaderActions() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return (
    <div className="flex items-center gap-1.5 sm:gap-2">
      <SettingsLink />
      <span className="mx-1 h-6 w-px bg-slate-200" aria-hidden />
      <UserMenu user={toUserView(user)} />
    </div>
  );
}

export function HeaderActionsSkeleton() {
  return (
    <div className="flex items-center gap-2" aria-hidden>
      <span className="size-9 animate-pulse rounded-lg bg-slate-100" />
      <span className="mx-1 h-6 w-px bg-slate-200" />
      <span className="size-9 animate-pulse rounded-full bg-slate-100" />
    </div>
  );
}
