import { redirect } from "next/navigation";

/** The full call list lives under Leads; the Calls section opens on Missed Calls. */
export default function Page() {
  redirect("/calls/missed");
}
