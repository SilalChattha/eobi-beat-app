"use client";
import { Suspense, useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const KEY = "beat-nav-depth";
let fromPop = false;
let popAt = 0;
if (typeof window !== "undefined") window.addEventListener("popstate", () => { fromPop = true; popAt = Date.now(); });

/**
 * Did we just arrive here with Back (in-app or the phone's), rather than by opening the page afresh?
 * Also true when the browser reloads a page it is going back to.
 */
export function cameBack() {
  if (Date.now() - popAt < 4000) return true;
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return nav?.type === "back_forward" && performance.now() < 10_000;
  } catch { return false; }
}

/** Counts in-app steps so Back buttons can go one step back instead of jumping to a fixed page. */
function Tracker() {
  const path = usePathname();
  const search = useSearchParams();
  useEffect(() => {
    if (window.history.state?.__sheet) return; // a sheet opening isn't a page step
    const d = Number(sessionStorage.getItem(KEY) || "-1");
    sessionStorage.setItem(KEY, String(fromPop ? Math.max(0, d - 1) : d + 1));
    fromPop = false;
  }, [path, search]);
  return null;
}

export function NavDepth() {
  return <Suspense fallback={null}><Tracker /></Suspense>;
}

export function canGoBack() {
  try { return Number(sessionStorage.getItem(KEY) || "0") > 0; } catch { return false; }
}
