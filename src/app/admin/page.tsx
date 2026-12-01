import { asc, desc, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireAdmin } from "@/lib/session";
import { Shell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { RegionCard, NewRegion, InviteForm, OfficerRow } from "@/components/AdminForms";

export const dynamic = "force-dynamic";

export default async function Admin() {
  const me = await requireAdmin();
  const [offices, beats, users, members, invites] = await Promise.all([
    db.select().from(schema.offices).orderBy(asc(schema.offices.name)),
    db.select().from(schema.beats).orderBy(asc(schema.beats.name)),
    db.select().from(schema.users).orderBy(asc(schema.users.name)),
    db.select().from(schema.beatMembers),
    db.select().from(schema.invites).where(ne(schema.invites.role, "reset")).orderBy(desc(schema.invites.expiresAt)).limit(20),
  ]);
  const regions = offices.map((o) => ({ id: o.id, name: o.name, code: o.code }));
  const beatList = beats.map((b) => ({ id: b.id, name: b.name, officeId: b.officeId }));
  const pending = invites.filter((i) => !i.usedAt && i.expiresAt > new Date());
  return (
    <Shell>
      <PageHeader title="Admin" sub={`${offices.length} region${offices.length === 1 ? "" : "s"} · ${beats.length} beats · ${users.length} officers`} back="/more" />
      <div className="flex flex-col gap-6 px-4 lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:px-0">
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between px-1">
            <h2 className="font-display text-[17px] font-semibold">Regions &amp; beats</h2>
            <span className="text-[12px] text-muted">Each region has its own letterhead and dispatch serial</span>
          </div>
          {offices.map((o) => (
            <RegionCard
              key={o.id}
              office={o}
              beats={beats.filter((b) => b.officeId === o.id).map((b) => ({
                id: b.id, name: b.name,
                members: users.filter((u) => members.some((m) => m.beatId === b.id && m.userId === u.id)).map((u) => ({ id: u.id, name: u.name, color: u.color })),
              }))}
              officerCount={users.filter((u) => u.officeId === o.id).length}
            />
          ))}
          <NewRegion />
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="font-display px-1 text-[17px] font-semibold">Officers</h2>
          <div className="card overflow-hidden">
            {users.map((u) => (
              <OfficerRow
                key={u.id}
                isMe={u.id === me.id}
                officer={{ id: u.id, name: u.name, email: u.email, color: u.color, designation: u.designation, phone: u.phone ?? "", role: u.role as "admin" | "officer", officeId: u.officeId }}
                beatIds={members.filter((m) => m.userId === u.id).map((m) => m.beatId)}
                regions={regions}
                beats={beatList}
              />
            ))}
          </div>
          <h2 className="font-display mt-3 px-1 text-[17px] font-semibold">Invite an officer</h2>
          <InviteForm regions={regions} beats={beatList} />
          {pending.length ? <div className="card p-3 text-[12px] text-muted">Waiting to join: {pending.map((i) => i.name).join(", ")}</div> : null}
        </section>
      </div>
    </Shell>
  );
}
