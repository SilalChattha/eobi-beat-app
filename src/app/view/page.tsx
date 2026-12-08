import { notFound } from "next/navigation";
import { requireMe } from "@/lib/session";
import { PdfViewer } from "@/components/PdfViewer";

export const dynamic = "force-dynamic";

/** /view?src=/api/notices/...&name=...&back=/leads/12: a PDF from the app, shown inside the app. */
export default async function View({ searchParams }: { searchParams: Promise<{ src?: string; name?: string; back?: string }> }) {
  await requireMe();
  const sp = await searchParams;
  const src = sp.src ?? "";
  // only the app's own notice PDFs
  if (!/^\/api\/notices\/[\w/?=&%.,+-]+$/.test(src)) notFound();
  const back = sp.back && sp.back.startsWith("/") && !sp.back.startsWith("//") ? sp.back : "/";
  return <PdfViewer src={src} name={(sp.name ?? "EOBI notice").slice(0, 120)} back={back} />;
}
