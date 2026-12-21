# Beat App helper (office PC)

Runs **Lead Finder** searches (Google Maps) and **live CBA checks** for the Beat App, and keeps the app's
**EOBI directory** up to date from CBA's database. It is the
EOBI Lead Finder's code driven from the app, so searches start, pause, resume and stop from the app.

## Set up (once per PC)

1. In the app: **Settings → Office PC helper → Connect a PC**. Copy the connection code.
2. Copy this `helper` folder to the PC and double-click **start_helper.bat**.
   The first time it installs its Python packages and asks for the app address and the code.
3. Leave the window open. The PC shows as "On now" in Settings.

Needs Python 3.10+ and Google Chrome (or Edge). For CBA, the PC must be on the EOBI network;
off the network, searches still run and their CBA step waits until a helper on the network is on.

## How pausing and resuming works

After every step (each map tile searched, each business page read, each CBA lookup) the helper sends
its checkpoint and the new results to the app, and the app's reply says whether to carry on, pause or stop.
So nothing found so far is lost, a paused search resumes exactly where it stopped, and if this PC is
switched off mid-search, any connected helper continues it. Ctrl+C in the window pauses the search too.

## Options

    start_helper.bat --show     show the browser (if Google asks for a robot check: solve it, then Resume)
    start_helper.bat --setup    connect again with a new code

`data/aliases.json`: other names businesses are registered under in CBA (as in the Lead Finder).
`data/browser_profile`: the helper's own browser profile. Never share it.

## Finding buildings for Near me (helper 1.1+)

Near me can send the buildings it couldn't place to the helper ("Find N buildings on Google Maps").
The helper searches each building's name on Google Maps the way a person would, picks the result whose
name matches the building, and sends back its position; every business in that building is then placed.
It resumes where it stopped. To get it, update this folder on the office PC (git pull) and restart
start_helper.bat. Older helpers are not given these searches.

## EOBI directory from CBA's database (helper 1.2+)

The helper keeps the app's EOBI directory (every employer registered with EOBI) in step with CBA. Whenever
this PC is on the EOBI network it reads CBA's database every 30 minutes, keeps a copy on this PC, and sends
the app only what changed. Then it looks for every business on our lists in that copy and flags the ones it
finds registered (the app shows them under "Found in CBA" for an officer to confirm). Live CBA checks and
Lead Finder's CBA step are answered from the copy, instantly.

Set it up once on the office PC:

1. `git pull` in this folder (or copy the new `helper` folder over the old one).
2. Run `start_helper.bat --db` and paste CBA's **read-only** connection string when asked, e.g.
   `user/password@host:1521/service` or `jdbc:oracle:thin:@host:1521:SID` (it asks for the user and password
   if the string doesn't include them). Typing is hidden.
   The connection is saved in `data\cba_db.json` with the password encrypted by Windows for this Windows
   user; it is never sent to the app.
3. It finds the employers table by itself, shows which columns it will use, reads the employers once and
   shows a few examples. If they look wrong, send `data\cba_schema.txt` (table and column names only, no data)
   to have `data\cba_map.json` corrected.
4. Say yes to "Start the helper by itself whenever Windows starts". It then starts minimised at sign-in;
   `start_helper.bat --autostart off` stops that.

Then start the helper as usual. `start_helper.bat --sync-now` reads CBA once and updates the app right away.
Its messages also go to `data\helper.log`.

If CBA's database is an older Oracle version (11g) the helper says so. Then:

1. From oracle.com, "Instant Client for Microsoft Windows (x64)", download **version 19c** Basic
   (`instantclient-basic-windows.x64-19.xx.zip`). Not 21c or 23ai: they can't connect to 11g databases.
2. Unzip it into `data\instantclient` (any depth is fine; the helper looks for `oci.dll`).
3. Install Microsoft's "Visual C++ Redistributable for Visual Studio 2015-2022 (x64)" (`vc_redist.x64.exe`).
4. Run `start_helper.bat --db` again.

Which CBA regions are "ours" (kept with addresses, and saved on phones for checking with no signal) is set in
the app: EOBI directory → Our regions. Other regions keep names and codes only.
