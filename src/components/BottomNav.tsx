"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./Icon";

const items = [
  { href: "/", label: "Today", icon: "home" },
  { href: "/leads", label: "Leads", icon: "list" },
  { href: "/leads/new", label: "Add", icon: "plus", fab: true },
  { href: "/notices", label: "Notices", icon: "doc" },
  { href: "/more", label: "More", icon: "settings" },
];

export function BottomNav() {
  const path = usePathname();
  const active = (h: string) => (h === "/" ? path === "/" : path === h || (path.startsWith(h + "/") && !path.startsWith("/leads/new")));
  return (
    <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-xl items-start justify-around pt-2">
        {items.map((it) =>
          it.fab ? (
            <Link key={it.href} href={it.href} aria-label="Add a business" className="-mt-6 flex h-14 w-14 items-center justify-center rounded-[18px] bg-brand text-white shadow-[0_6px_16px_rgba(14,90,60,0.3)]">
              <Icon name="plus" size={24} strokeWidth={2.4} />
            </Link>
          ) : (
            <Link key={it.href} href={it.href} className={`flex h-12 w-16 flex-col items-center justify-center gap-0.5 text-[11px] ${active(it.href) ? "font-semibold text-brand" : "font-medium text-muted"}`}>
              <Icon name={it.icon} size={22} />
              {it.label}
            </Link>
          ),
        )}
      </div>
    </nav>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-dvh max-w-xl pb-28">
      {children}
      <BottomNav />
    </div>
  );
}
