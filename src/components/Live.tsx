"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "./ui";

type Other = { id: number; name: string; color: string };

/** Polls /api/live: keeps presence fresh and refreshes the page when someone else changes data. */
export function Live({ leadId, showPresence = false }: { leadId?: number; showPresence?: boolean }) {
  const router = useRouter();
  const version = useRef<string | null>(null);
  const [others, setOthers] = useState<Other[]>([]);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.hidden || !navigator.onLine) return;
      try {
        const r = await fetch(`/api/live${leadId ? `?leadId=${leadId}` : ""}`, { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { others: Other[]; version: string };
        if (stop) return;
        setOthers(j.others);
        if (version.current !== null && j.version !== version.current) router.refresh();
        version.current = j.version;
      } catch {}
    };
    tick();
    const id = setInterval(tick, 15000);
    const onVis = () => { if (!document.hidden) tick(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { stop = true; clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, [leadId, router]);
  if (!showPresence || !others.length) return null;
  return (
    <span className="flex items-center gap-2 rounded-full border border-edge bg-white py-1 pl-1 pr-3">
      <span className="relative">
        <Avatar name={others[0].name} color={others[0].color} />
        <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-green-500" />
      </span>
      <span className="text-[12px] font-semibold text-soft">{others.map((o) => o.name.split(" ")[0]).join(", ")} {others.length > 1 ? "are" : "is"} also here</span>
    </span>
  );
}
