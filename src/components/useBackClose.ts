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
    let closedByBack = false;
    const onPop = () => { closedByBack = true; closeRef.current(); };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (!closedByBack && window.history.state?.__sheet === id) window.history.back();
    };
  }, []);
}
