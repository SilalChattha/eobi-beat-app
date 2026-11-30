# Beat App · EOBI

A mobile-first PWA for EOBI Beat Officers. It tracks unregistered employers, logs calls and visits, and generates the registration letter chain in bulk (1st Letter → First Reminder → Final Reminder → Show Cause), with each officer's signature. When two officers work the same beat, each one can clearly see what the other changed.

**Stack:** Next.js 15 (App Router) · Neon Postgres · Drizzle ORM · Tailwind v4 · @react-pdf/renderer · SheetJS. Deploys to Vercel.

---

## 1. First-time setup (about 10 minutes)

1. **Create the database.**
   - **On Vercel:** Project → Storage → Create → *Neon*. This adds `DATABASE_URL` to the project for you.
   - **Or on neon.tech:** create a project and copy the connection string.
2. **Local env.** Copy `.env.example` to `.env.local` and fill in:
   ```
   DATABASE_URL="postgresql://…neon.tech/neondb?sslmode=require"
   AUTH_SECRET="any long random string"   # e.g. openssl rand -base64 32
   ```
3. **Install and create the tables:**
   ```
   npm install
   npm run db:migrate
   ```
4. **Run it:** `npm run dev`, then open http://localhost:3000. The first visit opens **Setup**, where you create:
   - the admin account (you)
   - the office letterhead
   - the next dispatch serial number
   - the first beat

## 2. Deploy to Vercel

1. Push this folder to GitHub and import it in Vercel.
2. Make sure `DATABASE_URL` and `AUTH_SECRET` are set in **Project → Settings → Environment Variables**.
3. Deploy. Then open the site on your phone in Chrome → ⋮ → **Add to Home screen**.

## 3. Get your team and data in

- **Regions and beats:** More → Admin. Each region has its own letterhead, Final Reminder wording and dispatch serial; add beats under each region. Letters always use the region of the business's beat, whoever generates them.
- **Officers:** in Admin, tap an officer to set their designation, mobile, home region, access (officer or admin) and which beats they work, in any region. Officers only see businesses in their beats.
- **Invite Waqas:** More → Admin → *Invite an officer* (pick the region and beat). This gives you a one-time link (valid 7 days) that you can send on WhatsApp. He sets his own password and joins the beat.
- **Import a list:** More → Import a list.
  - **Excel / CSV:** columns are matched automatically (Hospital Name → Name, IPs → Insured persons…). Columns that don't match a built-in field become new fields on each business, and the Status values are mapped for you to confirm.
  - **Tables from a doc** (like the Gulberg field-visit list): select the tables *including the headings*, copy, and paste. Headings like "Al Hafeez Heights (83)" become each business's building.
- **Load the 16 Nov 2026 show-cause history** (167 businesses, with every earlier letter number and date read from the PDF):
  ```
  npm run seed:history -- --beat "Beat D"
  ```
  It is safe to run twice: businesses are matched by name, and letters already recorded are skipped.

## 4. How it works

| Feature | Where |
|---|---|
| Today: follow-ups due, @mentions, "Since you last looked", letters due | `/` |
| Leads: search by name, phone, building or ref no., filters, grouping by building, bulk select | `/leads` |
| Lead file: details, letter chain, quick log, history, notes and @mentions | `/leads/[id]` |
| Bulk notices: next letter worked out per business, per-business change, shared serial ref nos. | `/notices/new` |
| Print-ready PDF (one A4 page per letter) and dispatch register (.xlsx) | `/api/notices/[batch]/pdf`, `/register` |
| Star employers of interest (Today section + ★ Starred filter); mark resolved to hide from Today, counts and letters due (Resolved filter, Reopen) | lead page, bulk bar |
| Rename a list: pencil next to its name | `/leads?c=…` |
| Batches: reprint or cancel (cancelling puts each business back to its earlier status) | `/notices` |
| Signature: photo → shadows and paper removed, signatory line, PIN; default area officer for the footer (any team member) | `/settings` |
| Export a list back to Excel in its original columns, plus app columns | Leads → ⤓ |

**Letter chain.** Each letter quotes the reference numbers and dates of the letters actually sent before it, worked out from the history. If a First Reminder was skipped, the Show Cause cites only the letter and the final reminder. The app doesn't enforce gaps between letters: anything with no new letter for 7 days appears under *Letter due*. The Final Reminder wording can be **Lahore** (default) or **Karimabad**. Change it in Admin → Office letterhead.

**Reference numbers.** These come from the office's dispatch serial, which is reserved in one database statement. Two officers generating at the same moment can never get the same number. You can type a different first number on the review screen, and change the next serial in Admin.

**Collaboration.** Every field edit is stored with who made it, the old value and the new value. When Waqas opens a business you changed:
- he sees a banner, plus each changed field highlighted in your colour with the old value crossed out, until he taps *Mark as seen*
- the Leads list has a **New from team** filter
- Today shows "Silal updated N businesses"
- open screens refresh every 15 seconds, and show who else has the same business open
- writing @Waqas in a note puts it on his Today screen

**Offline.** Screens you have opened before load without signal. Calls, visits and notes logged offline are saved on the phone and synced when you're back online. Saving the same update twice never creates a duplicate.

**After a call.** If you tap *Call* in the app, the "How did the call go?" sheet opens as soon as you come back.

## 5. Database updates

When a new version needs extra columns, run `npm run db:migrate`. If you created the tables by pasting SQL into Neon instead, paste the new file from `drizzle/` instead (e.g. `drizzle/0001_area_officer_footer.sql`, `drizzle/0002_star_and_resolve.sql`).

## 6. Not built yet (next steps)

- Survey report and Registration Certificate letters (steps 5–6 of the suo-moto file)
- Phone push notifications for @mentions (they show on Today for now)
- Map view and reading visiting cards from a photo

## Project layout

```
src/db/schema.ts          tables (leads, activities, changes, notices, batches, users, beats…)
src/lib/server.ts         change tracking, logging, unseen-edit detection, screen queries
src/lib/letters.ts        letter-chain logic (next letter, citations)
src/lib/notices.ts        batch planning, serial reservation, PDF data
src/lib/pdf/letters.tsx   the four letter templates + letterhead + signature block
src/components/           screens (LeadsList, LeadView, QuickLog, BulkReview, ImportWizard, SignatureSettings…)
scripts/seed-history.ts   back-fill letter history from paper records
drizzle/                  SQL migration
```
