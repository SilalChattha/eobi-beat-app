"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "./Icon";

/**
 * Android/Chrome fires `beforeinstallprompt` when the app is installable. We hold on to it and
 * show our own banner; tapping Install opens Chrome's real install dialog.
 */
type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let deferred: BIPEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as BIPEvent; emit(); });
  window.addEventListener("appinstalled", () => { deferred = null; try { localStorage.setItem("beat-installed", "1"); } catch {} emit(); });
}
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

/** Is an install prompt available right now? */
export function useInstallPrompt() {
  const available = useSyncExternalStore(subscribe, () => !!deferred, () => false);
  const install = async () => {
    if (!deferred) return "unavailable" as const;
    const ev = deferred;
    await ev.prompt();
    const { outcome } = await ev.userChoice;
    deferred = null; emit();
    return outcome;
  };
  return { available, install };
}

const isStandalone = () =>
  typeof window !== "undefined" && (window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

const SNOOZE_DAYS = 14;

export function InstallBanner() {
  const { available, install } = useInstallPrompt();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    let snoozed = false;
    try {
      const t = Number(localStorage.getItem("beat-install-dismissed") || 0);
      snoozed = Date.now() - t < SNOOZE_DAYS * 86400000 || localStorage.getItem("beat-installed") === "1";
    } catch {}
    setHidden(snoozed || isStandalone());
  }, [available]);
  if (!available || hidden) return null;
  const dismiss = () => { try { localStorage.setItem("beat-install-dismissed", String(Date.now())); } catch {} setHidden(true); };
  return (
    <div role="dialog" aria-label="Install Beat App" className="sheet-enter fixed inset-x-3 bottom-[calc(104px+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-xl items-center gap-3 rounded-2xl bg-ink p-3 pr-2.5 text-white shadow-[0_10px_30px_rgba(0,0,0,0.25)] lg:hidden">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon-192.png" alt="" className="h-11 w-11 shrink-0 rounded-xl" />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold">Install Beat App</span>
        <span className="block text-[12px] leading-snug text-[#C9D3CC]">One tap from your home screen. Works with weak signal.</span>
      </span>
      <button onClick={dismiss} className="h-9 shrink-0 rounded-lg px-1.5 text-[13px] font-semibold text-[#C9D3CC]">Not now</button>
      <button onClick={() => install().then((o) => o === "dismissed" && dismiss())} className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#8FE0B0] px-3 text-[13px] font-bold text-[#08402A]">
        <Icon name="download" size={16} strokeWidth={2.4} />Install
      </button>
    </div>
  );
}

/** Button for the More page: install if the browser allows it, otherwise show how. */
export function InstallButton() {
  const { available, install } = useInstallPrompt();
  const [standalone, setStandalone] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => setStandalone(isStandalone()), []);
  if (standalone) return <p className="text-[12px] text-muted">Beat App is installed on this device.</p>;
  return (
    <div className="flex flex-col gap-2">
      <button className="btn btn-ghost w-full" onClick={() => (available ? install() : setHelp(true))}><Icon name="download" size={18} />Install app on this phone</button>
      {help ? <p className="text-[12px] text-muted">In Chrome, open the <b>⋮</b> menu and tap <b>Install app</b> (or <b>Add to Home screen</b>). On iPhone, use Safari’s <b>Share</b> button → <b>Add to Home Screen</b>.</p> : null}
    </div>
  );
}
