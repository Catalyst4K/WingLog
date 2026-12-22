# Settings

Settings has nine pages down the left, in three groups: **App** (General, Devices), **Accounts and add-ons** (SimBrief and Navigraph, GSX, ATC, Online network, Navdata) and **Your data** (Import and export, About and updates). A [second computer](09-two-computers.md) has no GSX, ATC, Online network or Navdata pages: those are set on the sim PC.

## General

| Setting | What it does |
|---|---|
| **Weights** | kg or lb. |
| **OFP altitudes** | Feet, metres, or **Hybrid**: each step climb in the unit it was planned in, feet for standard levels and metres where a route crosses airspace that assigns levels in metres (China, for example). |
| **App language** | English, Deutsch, Español, Français, Italiano, Русский, Українська, Nederlands (Nederland and België), Português (Brasil), 日本語, 한국어, 简体中文, 繁體中文（香港 or 台灣）, or **System** to follow Windows. Aviation terms (ILS, SID, STAR, FL, QNH, ICAO codes) and anything from SimBrief stay in English. |
| **Map language** | Choose a language for place names or select **App language** to follow the interface. **Local** uses each place’s own name. The available names depend on the map data. |
| **METAR wind speed** | Knots or m/s. |
| **Landing distances** | Feet or metres. |
| **Flight times** | UTC (the default) or **Local**, this computer's time. It covers finished flights: the Logbook, aircraft pages, Home and Stats. Schedule, Dispatch and Track stay in UTC. |
| **Theme** | Light, dark, or follow Windows. |
| **Background** | **Time of day** (the sky and maps follow this computer's clock) or **Plain**. |
| **Window: When I minimise the window** | **Taskbar** (the default) or **System tray**. In the tray WingLog takes no taskbar space and carries on tracking and serving the second screen; click the tray icon to bring the window back. Closing the window always closes WingLog on Windows, but while a flight is loaded or being tracked it asks first: the flight is kept, and you can resume or discard it when you open WingLog again. Not shown on a Mac. |
| **Window: Run in the background, Start with Windows** | For a sim PC used from a second computer (see [WingLog on two computers](09-two-computers.md)). |
| **Tracking: Start tracking automatically** | On: WingLog starts tracking when the aircraft settles at the departure. Off: press **Start tracking** on Track (Dispatch's **Fly** still sets the flight up). |
| **Tracking: Finish flights automatically** | On: the flight is saved once you're parked with the engines off after landing. Off: press **Finish & save**. |

![Settings, General](images/settings-ui.png)

## Devices

- **Add a device**: pairs a phone or tablet (see [Second screen](09-second-screen.md)) or another computer with WingLog (see [WingLog on two computers](09-two-computers.md)).
- **Paired with this PC**: everything that has paired, with a green light while it is connected, **Rename** and **Remove**.
- **On your home network**: **Computers** and **Phones and tablets** on or off, the port, and the address devices reach this PC on.
- **This computer**: whether the sim runs on this PC or on another.

On a second computer, the page shows the sim PC it is paired with, **Change address** (if the sim PC has moved) and **Forget**, and
**Add a device** to connect to one.

## SimBrief and Navigraph

- **SimBrief**: your username, and **Log in with Navigraph** for generating plans from WingLog.
## GSX

- **GSX ground services**: on/off, receipts folder, display currency (see [GSX](08-gsx.md)).
- **GSX Remote Control**: on/off, host and port.
## ATC

- **BeyondATC**: on/off and host (see [BeyondATC](07-beyondatc.md)).

## Online network

- **Online network**: VATSIM, IVAO or None (None hides every VATSIM and IVAO feature) and your member
  number, keeping BeyondATC while online, whether the map offers the sim traffic button, and whether the
  ATC areas keep themselves up to date from GitHub, with the releases in use and **Check now** (see
  [Online networks](10-online-networks.md)).
## Navdata

- **Navigation data**: which navigation data your sim has. With Navigraph it shows the AIRAC cycle,
  its revision and how long it is valid, and warns when it is behind the current cycle. With the
  sim's own data it says WingLog cannot read the cycle and goes by the AIRAC calendar. WingLog keeps
  what it reads from the sim for each airport, and reads it again when you update the sim's data, so
  install the new cycle in the Navigraph Hub first and then open your airports in WingLog.

## Import and export

Import or export your **Fleet** and **Logbook** as CSV or JSON. Choose the file format first.

- Fleet import skips registrations you already have.
- A logbook export is a summary of each flight and its landing, not a full backup (no route or OFP).
  For a full backup, copy the database (see [Installing and updating](02-installing.md)).

## About and updates

- WingLog's version, the simulation-only and not-affiliated notices, and the licence.
- **Run setup again** reopens the first-launch setup.
- **Updates**: whether WingLog checks for new versions automatically, **Check now**, the result
  of the last check, and **Download and install** when there is a newer version.

![Settings, About](images/settings-about.png)
