import Link from "next/link";
import { requireMe } from "@/lib/session";
import { Shell } from "@/components/AppShell";
import { Avatar, PageHeader } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { logout } from "@/app/actions";
import { InstallButton } from "@/components/InstallBanner";

export const dynamic = "force-dynamic";

export default async function More() {
  const me = await requireMe();
  const items = [
    { href: "/activity", icon: "list", title: "Recent activity", sub: "Visits, calls, letters and notes by the team" },
    { href: "/import", icon: "upload", title: "Import a list", sub: "Excel or CSV — each file becomes a list" },
    { href: "/settings", icon: "edit", title: "My signature & WhatsApp message", sub: me.signatureDataUrl ? "Signature set" : "No signature yet" },
    { href: "/directory", icon: "shield", title: "Registration check", sub: "Region directory and live CBA checks" },
    { href: "/finder", icon: "radar", title: "Lead Finder", sub: "Find new businesses on Google Maps" },
    { href: "/notices", icon: "doc", title: "Notice batches", sub: "Reprint, download register, cancel a batch" },
    ...(me.role === "admin" ? [{ href: "/admin", icon: "settings", title: "Admin", sub: "Office letterhead, beats, invite officers" }] : []),
  ];
  return (
    <Shell width="narrow">
      <PageHeader title="More" />
      <div className="mx-5 lg:mx-0 flex items-center gap-3 card p-4">
        <Avatar name={me.name} color={me.color} size={44} />
        <div className="min-w-0 flex-1"><div className="font-semibold">{me.name}</div><div className="truncate text-[13px] text-muted">{me.email} · {me.role === "admin" ? "Admin" : me.designation}</div></div>
      </div>
      <div className="mx-5 lg:mx-0 mt-3 card overflow-hidden">
        {items.map((i) => (
          <Link key={i.href} href={i.href} className="flex items-center gap-3 border-b border-line px-4 py-3.5 last:border-0">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-tint text-brand"><Icon name={i.icon} size={18} /></span>
            <span className="flex-1"><span className="block text-[15px] font-semibold">{i.title}</span><span className="block text-[12px] text-muted">{i.sub}</span></span>
          </Link>
        ))}
      </div>
      <div className="mx-5 mt-4 lg:mx-0"><InstallButton /></div>
      <form action={logout} className="mx-5 lg:mx-0 mt-4"><button className="btn btn-ghost w-full">Sign out</button></form>
    </Shell>
  );
}
