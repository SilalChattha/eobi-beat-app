import Link from "next/link";
import { statusOf } from "@/lib/constants";
import { Icon } from "./Icon";

export function StatusPill({ status, className = "" }: { status: string; className?: string }) {
  const s = statusOf(status);
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${className}`} style={{ background: s.bg, color: s.fg }}>{s.label}</span>;
}

export function Avatar({ name, color, size = 28 }: { name: string; color: string; size?: number }) {
  const initials = name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white" style={{ width: size, height: size, background: color, fontSize: size * 0.38 }}>
      {initials}
    </span>
  );
}

export function BackButton({ href, label = "Back" }: { href: string; label?: string }) {
  return (
    <Link href={href} aria-label={label} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] border border-edge bg-white">
      <Icon name="back" />
    </Link>
  );
}

export function PageHeader({ title, sub, back, right }: { title: string; sub?: React.ReactNode; back?: string; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-5 pb-3 pt-4 lg:px-0 lg:pb-5">
      {back ? <BackButton href={back} /> : null}
      <div className="min-w-0 flex-1">
        <h1 className="font-display truncate text-[22px] font-semibold leading-tight lg:text-[28px]">{title}</h1>
        {sub ? <div className="text-[12px] text-muted">{sub}</div> : null}
      </div>
      {right}
    </div>
  );
}

export function Empty({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="card mx-4 lg:mx-0 flex flex-col items-center gap-2 p-6 text-center">
      <div className="font-display text-[17px] font-semibold">{title}</div>
      <p className="text-[13px] text-muted">{body}</p>
      {action}
    </div>
  );
}
