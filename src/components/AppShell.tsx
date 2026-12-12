import { getMe } from "@/lib/session";
import { myBeats } from "@/lib/server";
import { BottomNav, Sidebar } from "./BottomNav";
import { LocalSync } from "./LocalSync";

const WIDTH = { normal: "lg:max-w-6xl", narrow: "lg:max-w-3xl" } as const;

/**
 * Phone: single column (max-w-xl) with a bottom bar.
 * Desktop (lg+): left sidebar and a wider content area that pages lay out in columns.
 */
export async function Shell({ children, bottomNav = true, width = "normal" }: { children: React.ReactNode; bottomNav?: boolean; width?: keyof typeof WIDTH }) {
  const me = await getMe();
  const beats = me ? await myBeats(me) : [];
  return (
    <div className="min-h-dvh">
      {me ? <LocalSync /> : null}
      {me ? <Sidebar me={{ name: me.name, email: me.email, color: me.color, isAdmin: me.role === "admin", beats: beats.map((b) => b.name) }} /> : null}
      <div className="lg:pl-60">
        <div className={`mx-auto w-full max-w-xl ${WIDTH[width]} ${bottomNav ? "pb-28" : ""} lg:px-6 lg:pb-12 lg:pt-4`}>{children}</div>
      </div>
      {bottomNav ? <BottomNav /> : null}
    </div>
  );
}
