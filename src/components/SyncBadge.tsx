"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { pending, removeDone } from "@/lib/outbox";
import { syncOutbox } from "@/app/actions";
import { Icon } from "./Icon";

/** Shows online/offline state and flushes updates logged while offline. */
export function SyncBadge() {
  const router = useRouter();
  const [online, setOnline] = useState(true);
  const [queued, setQueued] = useState(0);
  useEffect(() => {
    const refresh = async () => setQueued((await pending()).length);
    const flush = async () => {
      if (!navigator.onLine) return;
      const items = await pending();
      if (!items.length) return;
      try {
        const done = await syncOutbox(items);
        await removeDone(done);
        router.refresh();
      } catch {}
    };
    const up = () => { setOnline(navigator.onLine); flush(); };
    setOnline(navigator.onLine);
    refresh(); flush();
    window.addEventListener("online", up);
    window.addEventListener("offline", up);
    window.addEventListener("outbox-change", refresh);
    const id = setInterval(flush, 30000);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", up); window.removeEventListener("outbox-change", refresh); clearInterval(id); };
  }, [router]);
  if (!online) return <span className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-800"><Icon name="wifiOff" size={14} />Offline{queued ? ` · ${queued} to sync` : ""}</span>;
  if (queued) return <span className="text-[12px] font-semibold text-amber-800">Syncing {queued}…</span>;
  return <span className="flex items-center gap-1.5 text-[12px] text-muted"><span className="h-2 w-2 rounded-full bg-green-600" />Online</span>;
}
