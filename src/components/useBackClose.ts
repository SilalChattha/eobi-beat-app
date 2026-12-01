"use client";
import { useEffect, useRef } from "react";

/**
 * While a sheet/dialog is open, the phone's Back gesture closes it instead of leaving the page.
 * We add one history entry (keeping Next.js's own state so its router is unaffected) and remove it
 * again when the sheet is closed from inside.
 */
export function useBackClose(onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const id = `sheet-${Math.random().toString(36).slice(2)}`;
    window.history.pushState({ ...(window.history.state ?? {}), __sheet: id }, "");
    const at = window.location.pathname;
    let closedByBack = false;
    const onPop = () => { closedByBack = true; closeRef.current(); };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // our entry is still on top if it's still marked, or if we're on the same page (a refresh can wipe the mark)
      if (!closedByBack && (window.history.state?.__sheet === id || window.location.pathname === at)) window.history.back();
    };
  }, []);
}
