# Beat App helper (office PC)

Runs **Lead Finder** searches (Google Maps) and **live CBA checks** for the Beat App. It is the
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
