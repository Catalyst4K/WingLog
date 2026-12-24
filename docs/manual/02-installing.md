# Installing and updating

## Installing

These steps are for Windows. To install on a Mac as a second computer, see
[WingLog on two computers](09-two-computers.md).

1. Download the installer, `WingLog-<version>-win-x64.exe`, from WingLog's GitHub releases page or
   from flightsim.to. Both always carry the same version.
2. Run it. You can choose where WingLog is installed.
3. Windows may show a blue **Windows protected your PC** screen. WingLog's installer isn't
   code-signed (signing certificates cost more than a free project can justify), so SmartScreen
   doesn't recognise it yet. Choose **More info**, then **Run anyway**.

WingLog can start before or after Microsoft Flight Simulator, in either order. It connects to the
sim by itself and shows the connection in the top-right corner: **Sim** with three lights, green
once it's connected.

## Updating

WingLog checks GitHub for a newer version shortly after it starts and every few hours (you can
switch this off in **Settings → About and updates**). When there is one, a banner appears across the top:

- **What's new** shows the release notes.
- **Download and install** downloads the new version in the background, with its progress shown on
  the button. When it's ready the button becomes **Restart to update**: WingLog closes, installs the
  update quietly into the same folder, and starts again. This works on Windows and on a Mac.
- **Restart to update** won't run while a flight is in progress (loaded with Fly, or being tracked). Finish or cancel the flight first.
- On a Mac, WingLog must be in your **Applications** folder to update itself. It can't while you run
  it from the downloaded `.dmg`. After **Restart to update** the button reads **Installing…** for a
  few seconds before WingLog closes.
- If the update can't be installed, the banner says so. **Try again** downloads it again, and
  **Release page** opens the download page.
- On a copy of WingLog that can't install itself, **Download** opens the release page instead.
- **Skip this version** hides the banner until a newer version comes out.
- The **×** hides it until you next start WingLog.

The banner never appears while you're in the air.

Updating never touches your fleet, logbook or settings. You can also update by hand: on Windows, run the
new installer over the old one; on a Mac, download the new `.dmg`, quit WingLog and drag it into
**Applications** again. Nothing installs unless you press the button.
**Settings → About and updates → Check now** checks straight away.

## Where your data lives

Everything is in one database file, `winglog.db`, in a folder of your own:

- **Windows:** `%APPDATA%\WingLog`. Paste that into File Explorer's address bar to open it.
- **Mac:** `~/Library/Application Support/winglog`. In Finder, choose **Go → Go to Folder** and
  paste that.

- **Automatic backups.** Each time WingLog starts, it saves a copy of the database in the
  `backups` folder next to it, keeping the five most recent. A copy made just before an update
  changes the database is named `before-upgrade-…` and is kept apart (the last three), as are those
  made before the first sync with another computer or a cloud account (also the last three). If the copy before an update can't be
  made (a full drive, say), WingLog asks whether to update anyway or quit; quitting changes nothing.
- **Logs.** If something goes wrong, attach `main.log` to a bug report. On Windows it is in the
  `logs` folder next to the database; on a Mac it is in `~/Library/Logs/winglog`.
- **Exports.** To keep a copy of your fleet and logbook in a portable form, use
  **Settings → Import and export → Export** (see [Settings](12-settings.md)).

## Uninstalling

Use **Settings → Apps** in Windows, or drag WingLog from Applications to the Bin on a Mac. Your
database is left in place in case you reinstall; delete its folder (above) as well if you want it
gone.
