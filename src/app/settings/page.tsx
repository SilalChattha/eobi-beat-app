import { requireMe } from "@/lib/session";
import { Shell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { SignatureSettings } from "@/components/SignatureSettings";
import { PasswordForm } from "@/components/PasswordForm";
import { WaMessageSettings } from "@/components/WaMessageSettings";
import { HelperSettings } from "@/components/HelperSettings";
import { OfflineSettings } from "@/components/OfflineSettings";
import { helperStatus, isOnline } from "@/lib/helper";
import { headers } from "next/headers";
import { teamFor } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Settings() {
  const me = await requireMe();
  const hs = await helperStatus();
  const h = await headers();
  const appUrl = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
  const team = await teamFor(me);
  return (
    <Shell width="narrow">
      <PageHeader title="My signature & message" sub={`${me.name} · ${me.designation}`} back="/more" />
      <SignatureSettings
        team={team}
        initial={{
          dataUrl: me.signatureDataUrl, width: me.signatureWidth, signatoryLine: me.signatoryLine, showFooter: me.showFooter,
          phone: me.phone ?? "", hasPin: !!me.pinHash, pinRequired: me.pinRequired, footerName: me.footerName ?? me.name, footerCell: me.footerCell ?? me.phone ?? "",
        }}
      />
      <WaMessageSettings initial={me.waMessage ?? null} />
      <OfflineSettings />
      <HelperSettings appUrl={appUrl} helpers={hs.all.map((h) => ({ id: h.id, name: h.name, owner: h.owner, lastSeenAt: h.lastSeenAt?.toISOString() ?? null,
        online: isOnline(h), cbaReachable: h.cbaReachable, busy: h.busy, mine: h.userId === me.id || me.role === "admin" }))} />
      <div className="mx-4 mt-6 lg:mx-0"><PasswordForm /></div>
    </Shell>
  );
}
