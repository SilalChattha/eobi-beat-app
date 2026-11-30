"use client";
import { useActionState } from "react";
import { acceptInvite } from "@/app/actions";
import { Field } from "./AuthCard";

export function AcceptInviteForm({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState(acceptInvite, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <Field label="Email"><input className="input bg-paper" value={email} readOnly /></Field>
      <Field label="Mobile (printed on notices)"><input className="input" name="phone" placeholder="03xx-xxxxxxx" /></Field>
      <Field label="Choose a password (8+ characters)"><input className="input" name="password" type="password" minLength={8} required /></Field>
      {state?.error ? <p className="text-sm font-medium text-red-700">{state.error}</p> : null}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Creating…" : "Join Beat App"}</button>
    </form>
  );
}
