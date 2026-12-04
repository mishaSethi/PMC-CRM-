"use client";

import { Play } from "lucide-react";
import { useState } from "react";

/**
 * Loads the recording only when the user presses Play, so opening the call
 * list never fetches audio from Xelion. The audio is streamed, not stored.
 */
export function RecordingPlayer({ callId }: { callId: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  if (failed) return <span className="text-xs text-slate-500">Not available</span>;
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-md bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 ring-1 ring-inset ring-brand-200 hover:bg-brand-100"
      >
        <Play className="size-3.5" aria-hidden /> Play
      </button>
    );
  }
  return (
    <audio
      controls
      autoPlay
      preload="none"
      controlsList="nodownload"
      src={`/api/calls/${callId}/recording`}
      onError={() => setFailed(true)}
      className="h-8 w-56 max-w-full"
    />
  );
}
