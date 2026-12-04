"use client";

import clsx from "clsx";
import { useActionState, useState } from "react";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui/form";
import { inputClass } from "@/components/ui/styles";
import { SettingsPanel } from "@/components/settings/panel";
import { INITIAL_FORM_STATE } from "@/lib/form-state";
import { saveGeneralSettingsAction } from "@/modules/settings/actions";

type Day = { dayOfWeek: number; isOpen: boolean; opensAt: string; closesAt: string };
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function GeneralSettingsForm({ timezone, timezones, hours }: { timezone: string; timezones: string[]; hours: Day[] }) {
  const [state, action] = useActionState(saveGeneralSettingsAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};

  return (
    <ActionForm action={action} className="space-y-6">
      <FormMessage state={state} />
      <SettingsPanel title="Time zone" description="Used for opening hours, callback deadlines, reports and all dates shown in the CRM.">
        <label htmlFor="timezone" className="block text-sm font-medium text-slate-700">
          Clinic time zone
        </label>
        <select id="timezone" name="timezone" defaultValue={timezone} className={clsx(inputClass, "mt-1.5 max-w-sm")}>
          {timezones.map((tz) => (
            <option key={tz} value={tz}>
              {tz.replaceAll("_", " ")}
            </option>
          ))}
        </select>
        {err.timezone && <p className="mt-1.5 text-xs font-medium text-rose-600">{err.timezone}</p>}
      </SettingsPanel>

      <SettingsPanel
        title="Opening hours"
        description="Callback deadlines only count time while the clinic is open."
        footer={<SubmitButton pendingText="Saving…">Save general settings</SubmitButton>}
      >
        <ul className="divide-y divide-slate-100">
          {hours.map((d) => (
            <DayRow key={d.dayOfWeek} day={d} error={err[`day${d.dayOfWeek}`]} />
          ))}
        </ul>
      </SettingsPanel>
    </ActionForm>
  );
}

function DayRow({ day, error }: { day: Day; error?: string }) {
  const [open, setOpen] = useState(day.isOpen);
  const name = DAY_NAMES[day.dayOfWeek];
  const d = day.dayOfWeek;
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex w-36 cursor-pointer items-center gap-3 text-sm font-medium text-slate-800">
          <input
            type="checkbox"
            name={`day${d}_open`}
            checked={open}
            onChange={(e) => setOpen(e.target.checked)}
            className="size-4 rounded border-slate-300 accent-brand-600"
          />
          {name}
        </label>
        {open ? (
          <div className="flex items-center gap-2 text-sm text-slate-600">
            <input type="time" name={`day${d}_opens`} defaultValue={day.opensAt} aria-label={`${name} opens`} className={clsx(inputClass, "w-32")} required />
            <span>to</span>
            <input type="time" name={`day${d}_closes`} defaultValue={day.closesAt} aria-label={`${name} closes`} className={clsx(inputClass, "w-32")} required />
          </div>
        ) : (
          <span className="text-sm text-slate-400">Closed</span>
        )}
      </div>
      {error && <p className="mt-1.5 text-xs font-medium text-rose-600">{error}</p>}
    </li>
  );
}
