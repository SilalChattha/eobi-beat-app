import { Icon } from "../Icon";

const FEATURES: { icon: string; title: string; sub: string }[] = [
  { icon: "pin", title: "Plan the day's visits", sub: "Building by building, floor by floor" },
  { icon: "doc", title: "Issue notices in bulk", sub: "Signed letters, sent on WhatsApp" },
  { icon: "shield", title: "Check registration", sub: "EOBI directory, kept up to date from CBA" },
];

/**
 * The frame for signing in, accepting an invite, resetting a password and first-time setup.
 * Phones: a green header with the EOBI mark and the form card over it. Computers: brand panel + form.
 */
export function AuthCard({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-paper lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      {/* brand */}
      <section className="relative overflow-hidden bg-brand px-6 pb-24 pt-[max(2.5rem,env(safe-area-inset-top))] text-white lg:flex lg:flex-col lg:justify-between lg:px-14 lg:py-14">
        <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.09]">
          <defs>
            <pattern id="auth-grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="white" strokeWidth="1" /></pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#auth-grid)" />
        </svg>
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center gap-3.5">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white p-1.5 shadow-lg lg:h-16 lg:w-16">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/eobi-logo.png" alt="EOBI" className="h-full w-full object-contain" />
          </span>
          <span>
            <span className="block font-display text-[22px] font-semibold leading-tight lg:text-[26px]">Beat App</span>
            <span className="block text-[13px] text-white/75">Employees&apos; Old-Age Benefits Institution</span>
          </span>
        </div>
        <div className="relative mt-auto hidden flex-col gap-6 lg:flex">
          <p className="max-w-md font-display text-[32px] font-semibold leading-tight">Every unregistered employer on your beat, in one place.</p>
          <ul className="flex flex-col gap-4">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex items-center gap-3.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/12 ring-1 ring-white/20"><Icon name={f.icon} size={19} /></span>
                <span><span className="block text-[15px] font-semibold">{f.title}</span><span className="block text-[13px] text-white/70">{f.sub}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative mt-10 hidden text-[12px] text-white/55 lg:block">For authorised EOBI officers. Access is by invitation.</p>
      </section>

      {/* form */}
      <section className="relative -mt-16 flex flex-col items-center px-4 pb-10 lg:mt-0 lg:justify-center lg:px-10">
        <div className="w-full max-w-[420px] rounded-3xl bg-white p-6 shadow-[0_12px_40px_rgba(15,26,20,0.12)] ring-1 ring-line lg:p-8 lg:shadow-none lg:ring-0">
          <h1 className="font-display text-[24px] font-semibold leading-tight">{title}</h1>
          {sub ? <p className="mt-1 text-[14px] text-muted">{sub}</p> : null}
          <div className="mt-6">{children}</div>
        </div>
        <p className="mt-6 text-center text-[12px] text-muted lg:hidden">For authorised EOBI officers. Access is by invitation.</p>
      </section>
    </main>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-2"><span className="label">{label}</span>{hint}</span>
      {children}
    </label>
  );
}
