export default function Offline() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 px-6 text-center">
      <h1 className="font-display text-2xl font-semibold">You&apos;re offline</h1>
      <p className="text-[14px] text-muted">This screen hasn&apos;t been opened on this phone yet. Screens you&apos;ve opened before still work, and any call or visit you log is saved on the phone and synced when you&apos;re back online.</p>
      <a href="/" className="btn btn-primary mt-2">Try again</a>
    </main>
  );
}
