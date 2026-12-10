import clsx from "clsx";
import { formatWaitSeconds, type CallWait } from "@/lib/call-wait";

/** Caller waiting time for one call (see lib/call-wait). Never the call duration. */
export function WaitTime({ wait, long = false }: { wait: CallWait; long?: boolean }) {
  switch (wait.kind) {
    case "answered":
      return (
        <span
          className={clsx(
            "tabular-nums",
            wait.sec > 60 ? "font-medium text-rose-700" : wait.sec > 30 ? "font-medium text-amber-700" : "text-slate-700",
          )}
          title="Waited this long before a staff member answered"
        >
          {formatWaitSeconds(wait.sec)}
          {long && <span className="font-normal text-slate-500"> before a staff member answered</span>}
        </span>
      );
    case "abandoned":
      return wait.sec === null ? (
        <span className="text-slate-500">Not answered</span>
      ) : (
        <span className="tabular-nums text-slate-700" title="Not answered: the caller waited this long before the call ended">
          Not answered · waited {formatWaitSeconds(wait.sec)}
        </span>
      );
    case "voicemail":
      return (
        <span className="text-slate-500" title="Went to voicemail, so no staff member answered">
          Voicemail · not answered
        </span>
      );
    case "none":
      return <span className="text-slate-400">—</span>;
  }
}
