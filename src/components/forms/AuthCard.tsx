export function AuthCard({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-5 py-10">
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/eobi-logo.png" alt="EOBI" className="h-16 w-auto" />
        <div>
          <div className="font-display text-2xl font-semibold">{title}</div>
          {sub ? <div className="text-sm text-muted">{sub}</div> : null}
        </div>
      </div>
      <div className="card p-5">{children}</div>
    </main>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}
