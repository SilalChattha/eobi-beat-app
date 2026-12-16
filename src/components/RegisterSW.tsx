"use client";
import { useEffect } from "react";

export function RegisterSW() {
  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    // "_live" only tells the service worker to wait for the live app; keep it out of the address bar
    const u = new URL(location.href);
    if (u.searchParams.has("_live") && !u.searchParams.has("letter")) {
      u.searchParams.delete("_live");
      window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
    }
  }, []);
  return null;
}
