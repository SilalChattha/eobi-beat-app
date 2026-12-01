"use client";
import { useState } from "react";
import { Icon } from "../Icon";

/** Password box with Show/Hide and a Caps Lock warning. */
export function PasswordInput({ name, autoComplete, minLength, placeholder, autoFocus }: {
  name: string; autoComplete: string; minLength?: number; placeholder?: string; autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const check = (e: React.KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.("CapsLock") ?? false);
  return (
    <span className="flex flex-col gap-1">
      <span className="relative block">
        <input className="input w-full pr-12" name={name} type={show ? "text" : "password"} autoComplete={autoComplete} minLength={minLength}
          placeholder={placeholder} autoFocus={autoFocus} required autoCapitalize="off" autoCorrect="off" spellCheck={false}
          onKeyDown={check} onKeyUp={check} onBlur={() => setCaps(false)} />
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}
          className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-muted hover:text-ink">
          <Icon name={show ? "eyeOff" : "eye"} size={19} />
        </button>
      </span>
      {caps ? <span className="flex items-center gap-1 text-[12px] font-medium text-[#7A4D00]"><Icon name="alert" size={13} />Caps Lock is on</span> : null}
    </span>
  );
}
