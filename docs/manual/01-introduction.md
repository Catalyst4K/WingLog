# Introduction

WingLog is a free companion app for Microsoft Flight Simulator 2024. It keeps your fleet, plans
flights with SimBrief, tracks them live from the sim, and keeps a logbook with a proper landing
report for every touchdown. It also works alongside two popular add-ons, GSX Pro and BeyondATC, if
you have them.

> **For flight simulation use only.** WingLog must never be used for real-world navigation,
> flight planning, or in a real aircraft.

## What WingLog does

| Page | What it's for |
|---|---|
| **Home** | The page WingLog opens on: a globe of every route you have flown, your totals, and what to fly next. |
| **Fleet** | Your aircraft: registration, type, airline, photo, SimBrief profile, hours, flights, landings, and where each one last parked. |
| **Dispatch** | Plan a flight with SimBrief, check the weather, choose your departure and arrival procedures, then press **Fly**. |
| **Track** | The live flight: map, phase, times, procedures, weather, taxi routes, and automatic start and finish. |
| **Ground services** | GSX Pro's menu and services, run from inside WingLog (when turned on). |
| **BeyondATC** | BeyondATC's clearances, radio calls, actions and frequencies, plus automatic step climbs (when turned on). |
| **Second screen** | Your flight on a phone or tablet on the same Wi-Fi: the live map, your plan, GSX and BeyondATC (when turned on in Settings). |
| **Logbook** | Every flight and every landing, with charts, a map of the route flown and a 0-100 landing score. |
| **Settings** | Units, language, theme, add-ons, tracking, your data, updates, and About. |

## Home

WingLog opens on **Home**, unless a flight is planned or in progress, when it opens on **Track**.

![Home: your totals, a globe of the routes you have flown, and your last flight](images/home.png)

Behind everything is a globe with a line for every route in your logbook; the more often you have flown
a route, the stronger its line. Drag the globe to turn it, scroll or pinch to zoom, and double-click
to return to the opening view. In a narrow window, scrolling moves the page; hold Ctrl while
scrolling, or pinch, to zoom.

- **Your totals** (flights, block hours, distance, airports and aircraft) sit over the globe,
  with one record that changes each time you open the page, such as your longest flight. Click them to
  open the Logbook's **Stats** tab.
- **The pane on the right** shows the flight now (planned or in progress), your last flight with its
  landing score, and where you could fly next: the places you usually fly to from the airport you last
  landed at, most flown first. Click one to open Dispatch; its airports aren't filled in for you yet.
  With no flights yet, **Open Dispatch** takes you there.
- With an empty logbook the page shows everything at zero until your first flight is done.

## Requirements

- Windows 10 or 11, 64-bit, for the PC that runs the sim. A second computer can be a Mac or another
  Windows PC (see [WingLog on two computers](09-two-computers.md)).
- Microsoft Flight Simulator 2024 for live tracking. Fleet, Dispatch and the Logbook work without
  the sim running.
- A free SimBrief account for flight planning.
- Optional: GSX Pro, BeyondATC.

## Your data stays on your computers

Your fleet and logbook live in a database on your own computer (and, with two computers, a copy on
each, kept in step over your home network). WingLog only goes online for the features that need it:

| What | When | What's sent |
|---|---|---|
| SimBrief / Navigraph | Planning or fetching a flight, logging in | Your SimBrief username or login, through WingLog's own login service |
| Weather | Showing METARs | Airport codes |
| Map | Showing the map | The map area you're looking at |
| Aircraft lookup | Pressing **Look up** in Fleet | The registration |
| Exchange rates | Showing GSX invoices in your currency | The currencies |
| Airline logos | Showing an airline | The airline code |
| Update check | Shortly after launch and every few hours, if switched on | A request for the latest version number only |
| Update download | Only when you press **Download and install** | A request for WingLog's installer from its GitHub release |

There are no analytics, no tracking and no adverts.

## Not affiliated

WingLog is an independent, free project. It is not affiliated with, endorsed by, or sponsored by
Microsoft Corporation, Asobo Studio, Skirmish Mode Games (BeyondATC), FSDreamTeam (GSX), Navigraph
(SimBrief), or OpenFreeMap. "Microsoft Flight Simulator", "BeyondATC", "GSX", "SimBrief" and
"Navigraph" are trademarks of their respective owners. GSX Pro and BeyondATC are separate products
that you need to own to use WingLog's features for them.
