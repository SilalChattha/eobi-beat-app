import { requireMe } from "@/lib/session";
import { Shell } from "@/components/AppShell";
import { NearMe } from "@/components/NearMe";

export const dynamic = "force-dynamic";
// placing businesses looks buildings up one a second (the open map service's limit), a batch per call
export const maxDuration = 60;

export default async function NearPage() {
  await requireMe();
  return <Shell><NearMe /></Shell>;
}
