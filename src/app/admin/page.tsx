import { asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireAdmin } from "@/lib/session";
import { Shell } from "@/components/AppShell";
import { PageHeader, Avatar } from "@/components/ui";
import { OfficeForm, BeatForm, InviteForm, MemberToggle } from "@/components/AdminForms";

export const dynamic = "force-dynamic";

export default async function Admin() {
  const me = await requireAdmin();
  const [office] = await db.select().from(schema.offices).where(eq(schema.offices.id, me.officeId!));
  const beats = await db.select().from(schema.beats).orderBy(asc(schema.beats.name));
  const users = await db.select().from(schema.users).orderBy(asc(schema.users.name));
  const members = await db.select().from(schema.beatMembers);
  const invites = await db.select().from(schema.invites).orderBy(desc(schema.invites.expiresAt)).limit(10);
  return (
    <Shell>
      <PageHeader title="Admin" sub="Office, beats and team" back="/more" />
      <div className="flex flex-col gap-4 px-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:px-0">
        <section className="flex flex-col gap-2">
          <h2 className="font-display px-1 text-[16px] font-semibold">Invite an officer</h2>
          <InviteForm beats={beats.map((b) => ({ id: b.id, name: b.name }))} />
          {invites.filter((i) => !i.usedAt && i.expiresAt > new Date()).length ? (
            <div className="card p-3 text-[12px] text-muted">Pending: {invites.filter((i) => !i.usedAt && i.expiresAt > new Date()).map((i) => i.name).join(", ")}</div>
          ) : null}
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-display px-1 text-[16px] font-semibold">Beats &amp; members</h2>
          {beats.map((b) => (
            <div key={b.id} className="card p-3.5">
              <div className="mb-2 text-[15px] font-semibold">{b.name}</div>
              <div className="flex flex-col gap-1.5">
                {users.map((u) => (
                  <div key={u.id} className="flex items-center gap-2.5">
                    <Avatar name={u.name} color={u.color} size={26} />
                    <span className="flex-1 text-[13px]">{u.name} <span className="text-muted">· {u.role === "admin" ? "Admin" : u.designation}</span></span>
                    <MemberToggle beatId={b.id} userId={u.id} member={members.some((m) => m.beatId === b.id && m.userId === u.id)} />
                  </div>
                ))}
              </div>
            </div>
          ))}
          <BeatForm />
        </section>

        <section className="flex flex-col gap-2 lg:col-start-2 lg:row-start-1 lg:row-span-2">
          <h2 className="font-display px-1 text-[16px] font-semibold">Office letterhead</h2>
          {office ? <OfficeForm office={office} /> : null}
        </section>
      </div>
    </Shell>
  );
}
