"use client";
import { useActionState } from "react";
import { changePassword } from "@/app/actions";

export function PasswordForm() {
  const [state, action, pending] = useActionState(changePassword, undefined);
  return (
    <form action={action} className="card flex flex-col gap-3 p-3.5">
      <div className="font-display text-[16px] font-semibold">Change password</div>
      <input className="input" name="current" type="password" placeholder="Current password" autoComplete="current-password" required />
      <input className="input" name="next" type="password" placeholder="New password (8+ characters)" autoComplete="new-password" minLength={8} required />
      {state?.error ? <p className="text-sm text-red-700">{state.error}</p> : state?.ok ? <p className="text-sm text-brand">{state.ok}</p> : null}
      <button className="btn btn-ghost" disabled={pending}>{pending ? "Saving…" : "Change password"}</button>
    </form>
  );
}
