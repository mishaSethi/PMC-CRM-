"use client";

import { Camera, Trash2 } from "lucide-react";
import { useActionState, useRef, useState, useTransition } from "react";
import { Avatar } from "@/components/ui/avatar";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { buttonClass } from "@/components/ui/styles";
import { SettingsPanel } from "@/components/settings/panel";
import type { UserView } from "@/lib/auth/dal";
import { INITIAL_FORM_STATE, type FormState } from "@/lib/form-state";
import { removeAvatarAction, updateProfileAction, uploadAvatarAction } from "@/modules/account/actions";

export function ProfileForms({ user, canEditEmail }: { user: UserView; canEditEmail: boolean }) {
  return (
    <>
      <AvatarPanel user={user} />
      <DetailsPanel user={user} canEditEmail={canEditEmail} />
    </>
  );
}

/** Crops the picture to a centred square and shrinks it to 256 px before upload. */
async function resizeImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const size = Math.min(256, side);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not supported");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close();
  const toBlob = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  const blob = (await toBlob("image/webp")) ?? (await toBlob("image/jpeg"));
  if (!blob) throw new Error("Could not process the image");
  return blob;
}

function AvatarPanel({ user }: { user: UserView }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<FormState>(INITIAL_FORM_STATE);
  const [pending, startTransition] = useTransition();

  const onFile = (file: File | undefined) => {
    if (!file) return;
    startTransition(async () => {
      try {
        if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
          setState({ error: "Use a PNG, JPEG or WebP image." });
          return;
        }
        if (file.size > 10 * 1024 * 1024) {
          setState({ error: "The image is too large (10 MB maximum)." });
          return;
        }
        const blob = await resizeImage(file);
        const fd = new FormData();
        fd.set("avatar", new File([blob], "avatar", { type: blob.type }));
        setState(await uploadAvatarAction(INITIAL_FORM_STATE, fd));
      } catch {
        setState({ error: "That image could not be read. Try a different file." });
      } finally {
        if (inputRef.current) inputRef.current.value = "";
      }
    });
  };

  const onRemove = () => startTransition(async () => setState(await removeAvatarAction()));

  return (
    <SettingsPanel title="Profile picture" description="Shown in the header and next to your work in the CRM.">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <Avatar name={user.name} initials={user.initials} src={user.avatarUrl} size="xl" className="ring-4 ring-slate-100" />
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass("secondary")} disabled={pending} onClick={() => inputRef.current?.click()}>
              <Camera className="size-4" aria-hidden />
              {pending ? "Saving…" : user.avatarUrl ? "Change picture" : "Upload picture"}
            </button>
            {user.avatarUrl && (
              <button type="button" className={buttonClass("danger")} disabled={pending} onClick={onRemove}>
                <Trash2 className="size-4" aria-hidden />
                Remove
              </button>
            )}
          </div>
          <p className="text-xs text-slate-500">PNG, JPEG or WebP. It is cropped to a square and resized.</p>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            aria-label="Choose profile picture"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
        </div>
      </div>
      {(state.error || state.message) && (
        <div className="mt-4">
          <FormMessage state={state} />
        </div>
      )}
    </SettingsPanel>
  );
}

function DetailsPanel({ user, canEditEmail }: { user: UserView; canEditEmail: boolean }) {
  const [state, action] = useActionState(updateProfileAction, INITIAL_FORM_STATE);
  const err = state.fieldErrors ?? {};

  return (
    <ActionForm action={action}>
      <SettingsPanel
        title="Personal details"
        description="Your name as other CRM users see it."
        footer={<SubmitButton pendingText="Saving…">Save changes</SubmitButton>}
      >
        <div className="space-y-5">
          <FormMessage state={state} />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Full name" name="name" defaultValue={user.name} autoComplete="name" required error={err.name} />
            <Field
              label="Email address"
              name="email"
              type="email"
              defaultValue={user.email}
              disabled={!canEditEmail}
              error={err.email}
              hint={canEditEmail ? "This is also your sign-in name." : "Used to sign in. Ask an administrator to change it."}
            />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-700">Assigned role</p>
            <p className="mt-1.5 flex flex-wrap gap-1.5">
              {user.roleNames.length > 0 ? (
                user.roleNames.map((r) => (
                  <span key={r} className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-inset ring-brand-200">
                    {r}
                  </span>
                ))
              ) : (
                <span className="text-sm text-slate-500">No role assigned</span>
              )}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">Roles are assigned by an administrator in User Management.</p>
          </div>
        </div>
      </SettingsPanel>
    </ActionForm>
  );
}
