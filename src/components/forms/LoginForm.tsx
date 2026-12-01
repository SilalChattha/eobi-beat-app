"use client";
import { useActionState, useEffect, useState } from "react";
import { login } from "@/app/actions";
import { Field } from "./AuthCard";
import { PasswordInput } from "./PasswordInput";
import { Icon } from "../Icon";

const LAST = "beat-last-email";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, undefined);
  const [email, setEmail] = useState("");
  const [known, setKnown] = useState(false); // email remembered from last time on this device
  const [forgot, setForgot] = useState(false);
  useEffect(() => { try { const e = localStorage.getItem(LAST); if (e) { setEmail(e); setKnown(true); } } catch { /* private mode */ } }, []);

  return (
    <form action={action} onSubmit={() => { try { localStorage.setItem(LAST, email.trim().toLowerCase()); } catch { /* private mode */ } }} className="flex flex-col gap-4">
      {known ? (
        <div className="flex items-center gap-3 rounded-2xl bg-paper px-3.5 py-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[15px] font-bold uppercase text-brand">{email[0]}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[12px] text-muted">Welcome back</span>
            <span className="block truncate text-[14px] font-semibold">{email}</span>
          </span>
          <button type="button" onClick={() => { setKnown(false); setEmail(""); try { localStorage.removeItem(LAST); } catch { /* */ } }} className="shrink-0 text-[13px] font-semibold text-brand">Not you?</button>
          <input type="email" name="email" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden className="sr-only" />
        </div>
      ) : (
        <Field label="Email">
          <input className="input" name="email" type="email" inputMode="email" autoComplete="username" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required autoFocus />
        </Field>
      )}
      <Field label="Password" hint={<button type="button" onClick={() => setForgot((f) => !f)} className="text-[12px] font-semibold text-brand">Forgot password?</button>}>
        <PasswordInput name="password" autoComplete="current-password" autoFocus={known} />
      </Field>
      {forgot ? (
        <div className="flex gap-2.5 rounded-xl bg-brand-wash px-3.5 py-3 text-[13px] leading-snug text-soft">
          <Icon name="lock" size={16} className="mt-0.5 shrink-0 text-brand" />
          <span>Ask your admin for a <b className="text-ink">password reset link</b> (Admin → Officers → your name). It works once, for 2 days, and lets you choose a new password.</span>
        </div>
      ) : null}
      {state?.error ? (
        <div role="alert" className="flex items-center gap-2.5 rounded-xl border border-[#F2B8B0] bg-[#FFF1EF] px-3.5 py-2.5 text-[13px] font-medium text-[#9A2A1C]">
          <Icon name="alert" size={16} className="shrink-0" />{state.error}
        </div>
      ) : null}
      <button className="btn btn-primary mt-1 min-h-[52px] gap-2 text-[16px]" disabled={pending}>
        {pending ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />Signing in…</> : "Sign in"}
      </button>
      <p className="text-center text-[12px] text-muted">New officer? Your admin sends you an invite link.</p>
    </form>
  );
}
