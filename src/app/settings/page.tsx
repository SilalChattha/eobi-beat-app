import { requireMe } from "@/lib/session";
import { Shell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { SignatureSettings } from "@/components/SignatureSettings";
import { PasswordForm } from "@/components/PasswordForm";

export const dynamic = "force-dynamic";

export default async function Settings() {
  const me = await requireMe();
  return (
    <Shell width="narrow">
      <PageHeader title="My signature" sub={`${me.name} · ${me.designation}`} back="/more" />
      <SignatureSettings
        initial={{ dataUrl: me.signatureDataUrl, width: me.signatureWidth, signatoryLine: me.signatoryLine, showFooter: me.showFooter, phone: me.phone ?? "", hasPin: !!me.pinHash, name: me.name }}
      />
      <div className="mx-4 mt-6 lg:mx-0"><PasswordForm /></div>
    </Shell>
  );
}
