import { requireMe } from "@/lib/session";
import { Shell } from "@/components/AppShell";
import { NearMe } from "@/components/NearMe";

export const dynamic = "force-dynamic";

export default async function NearPage() {
  await requireMe();
  return <Shell><NearMe /></Shell>;
}
