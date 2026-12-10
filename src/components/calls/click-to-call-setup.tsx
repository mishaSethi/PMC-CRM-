import { connection } from "next/server";
import { getEnv } from "@/lib/env";
import { ClickToCallHost } from "./click-to-call";

/** Reads the click-to-call link format at request time (not at build time) and mounts the popup. */
export async function ClickToCallSetup() {
  await connection();
  const v = getEnv().CLICK_TO_CALL_URL;
  return <ClickToCallHost template={v === "off" ? null : v} />;
}
