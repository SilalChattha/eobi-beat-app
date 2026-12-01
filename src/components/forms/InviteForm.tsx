"use client";
import { useActionState } from "react";
import { acceptInvite } from "@/app/actions";
import { Field } from "./AuthCard";
import { PasswordInput } from "./PasswordInput";

export function AcceptInviteForm({ token, email, reset = false }: { token: string; email: string; reset?: boolean }) {
  const [state, action, pending] = useActionState(acceptInvite, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <Field label="Email"><input className="input bg-paper" value={email} readOnly autoComplete="username" /></Field>
      {reset ? null : <Field label="Mobile (printed on notices)"><input className="input" name="phone" type="tel" inputMode="tel" placeholder="03xx-xxxxxxx" /></Field>}
      <Field label={reset ? "New password (8+ characters)" : "Choose a password (8+ characters)"}><PasswordInput name="password" autoComplete="new-password" minLength={8} autoFocus /></Field>
      {state?.error ? <p className="text-sm font-medium text-red-700">{state.error}</p> : null}
      <button className="btn btn-primary min-h-[52px] text-[16px]" disabled={pending}>{pending ? (reset ? "Saving…" : "Creating…") : reset ? "Save and sign in" : "Join Beat App"}</button>
    </form>
  );
}
