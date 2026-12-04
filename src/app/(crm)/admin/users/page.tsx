import { redirect } from "next/navigation";

/** User Management now lives in Settings; keeps old links and bookmarks working. */
export default function OldUserManagementPage() {
  redirect("/settings/users");
}
