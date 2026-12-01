"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./Icon";
import { Avatar } from "./ui";

const mobileItems = [
  { href: "/", label: "Today", icon: "home" },
  { href: "/leads", label: "Leads", icon: "list" },
  { href: "/leads/new", label: "Add", icon: "plus", fab: true },
  { href: "/notices", label: "Notices", icon: "doc" },
  { href: "/more", label: "More", icon: "settings" },
];

function useActive() {
  const path = usePathname();
  return (h: string) =>
    h === "/" ? path === "/" : h === "/leads" ? path === "/leads" || (path.startsWith("/leads/") && !path.startsWith("/leads/new")) : path === h || path.startsWith(h + "/");
}

/** Phone: bottom bar. Hidden on wide screens, where the sidebar takes over. */
export function BottomNav() {
  const active = useActive();
  return (
    <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 backdrop-blur lg:hidden">
      <div className="mx-auto flex max-w-xl items-start justify-around pt-2">
        {mobileItems.map((it) =>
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

/** Wide screens: fixed left sidebar. */
export function Sidebar({ me }: { me: { name: string; email: string; color: string; isAdmin: boolean; beats: string[] } }) {
  const active = useActive();
  const groups = [
    [
      { href: "/", label: "Today", icon: "home" },
      { href: "/leads", label: "Leads", icon: "list" },
      { href: "/directory", label: "Registration check", icon: "shield" },
      { href: "/finder", label: "Lead Finder", icon: "radar" },
      { href: "/notices", label: "Notices", icon: "doc" },
    ],
    [
      { href: "/import", label: "Import a list", icon: "upload" },
      { href: "/settings", label: "My signature & message", icon: "edit" },
      ...(me.isAdmin ? [{ href: "/admin", label: "Admin", icon: "settings" }] : []),
    ],
  ];
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-white px-3 py-5 lg:flex">
      <Link href="/" className="mb-6 flex items-center gap-2.5 px-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/eobi-logo.png" alt="EOBI" className="h-11 w-auto shrink-0" />
        <span className="min-w-0 leading-tight">
          <span className="block font-display text-[16px] font-semibold">Beat App</span>
          <span className="block truncate text-[11px] text-muted">EOBI · {me.beats.length > 2 ? `${me.beats.length} beats` : me.beats.join(", ") || "No beat"}</span>
        </span>
      </Link>
      <Link href="/leads/new" className="btn btn-primary mb-5 min-h-10 text-[14px]"><Icon name="plus" size={18} />Add business</Link>
      <nav className="flex flex-1 flex-col gap-5">
        {groups.map((g, i) => (
          <div key={i} className="flex flex-col gap-0.5">
            {g.map((it) => (
              <Link key={it.href} href={it.href}
                className={`flex h-10 items-center gap-3 rounded-xl px-3 text-[14px] ${active(it.href) ? "bg-brand-tint font-semibold text-brand" : "font-medium text-soft hover:bg-paper"}`}>
                <Icon name={it.icon} size={18} />
                {it.label}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <Link href="/more" className="flex items-center gap-2.5 rounded-xl px-2 py-2 hover:bg-paper">
        <Avatar name={me.name} color={me.color} size={34} />
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[13px] font-semibold">{me.name}</span>
          <span className="block truncate text-[11px] text-muted">{me.email}</span>
        </span>
      </Link>
    </aside>
  );
}
