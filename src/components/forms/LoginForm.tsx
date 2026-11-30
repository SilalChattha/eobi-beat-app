"use client";
import { useActionState } from "react";
import { login } from "@/app/actions";
import { Field } from "./AuthCard";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Email"><input className="input" name="email" type="email" autoComplete="email" required /></Field>
      <Field label="Password"><input className="input" name="password" type="password" autoComplete="current-password" required /></Field>
      {state?.error ? <p className="text-sm font-medium text-red-700">{state.error}</p> : null}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
