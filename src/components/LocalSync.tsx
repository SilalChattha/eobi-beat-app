"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useLocalMode } from "@/lib/local/mode";
import { startSync } from "@/lib/local/sync";
import { saveLog } from "@/lib/local/actions";

/** Keeps this phone's copy of the beats fresh and sends changes saved offline. Mounted on every signed-in screen. */
export function LocalSync() {
  const router = useRouter();
  const local = useLocalMode();
  // changes that were waiting reach the server: refresh what this (server-drawn) screen shows
  useEffect(() => {
    if (local) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const done = () => { if (t) clearTimeout(t); t = setTimeout(() => router.refresh(), 600); };
    window.addEventListener("beat-op-done", done);
    return () => { window.removeEventListener("beat-op-done", done); if (t) clearTimeout(t); };
  }, [router, local]);
  useEffect(() => {
    startSync();
    // visits logged with the earlier offline outbox: move them into the new queue once
    void (async () => {
      try {
        const { get, del } = await import("idb-keyval");
        const old = (await get("beat-outbox")) as Parameters<typeof saveLog>[0][] | undefined;
        if (old?.length) { await del("beat-outbox"); for (const it of old) await saveLog(it); }
      } catch { /* nothing to move */ }
    })();
  }, []);
  return null;
}
