"use client";
import { useActionState } from "react";
import { setupFirstAdmin } from "@/app/actions";
import { Field } from "./AuthCard";

export function SetupForm() {
  const [state, action, pending] = useActionState(setupFirstAdmin, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="label text-brand">You (admin)</div>
      <Field label="Full name"><input className="input" name="name" required /></Field>
      <Field label="Email"><input className="input" name="email" type="email" required /></Field>
      <Field label="Password (8+ characters)"><input className="input" name="password" type="password" minLength={8} required /></Field>
      <div className="label mt-2 text-brand">Regional office (letterhead)</div>
      <Field label="Office name"><input className="input" name="officeName" defaultValue="Regional Office Lahore North" required /></Field>
      <Field label="Short code"><input className="input" name="officeCode" defaultValue="LHRN" required /></Field>
      <Field label="Address lines (one per line)"><textarea className="input" name="address" rows={2} defaultValue={"105-Allama Iqbal Road, Garhi Shahu\nLahore"} required /></Field>
      <Field label="Phone"><input className="input" name="phone" defaultValue="042-99333322" required /></Field>
      <Field label="Ref. no. prefix"><input className="input" name="refPrefix" defaultValue="EOBI/RO/LHRN/R&C/" required /></Field>
      <Field label="Next dispatch serial no."><input className="input" name="nextRef" type="number" defaultValue={6976} required /></Field>
      <Field label="Your first beat"><input className="input" name="beatName" defaultValue="Beat D" required /></Field>
      {state?.error ? <p className="text-sm font-medium text-red-700">{state.error}</p> : null}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Setting up…" : "Create workspace"}</button>
    </form>
  );
}
