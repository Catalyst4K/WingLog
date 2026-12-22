# Logbook

Every completed flight lands in the Logbook. The top of the page shows your totals: flights, flight
hours and miles flown. Dates and times of finished flights are in UTC; to see them in this computer's
time instead, choose **Local** under **Settings → General → Units → Flight times**.

If you run your own airlines ([Fleet](04-fleet.md)), choose **All**, **Personal** or an airline along the top. An airline's page lists
the flights flown for it, from the date of its first flight, and its Stats cover only those flights. Home's totals always count every
flight.

## Stats

The **Stats** tab lists your records: most flown route, longest flight, favourite aircraft type, most
flown aircraft, most visited airport, countries visited, first flight, busiest month and smoothest
landing. A record WingLog can't work out yet is left out. Beside the list (or under it in a narrow
window) are your flights over the last 12 months, your most flown routes and your aircraft types.
Click your longest flight, first flight or smoothest landing to open it. The records marked with a dot
take turns on Home, one each time you open it.

![The Stats tab](images/logbook-stats.png)

## Flights and Landings

- **Flights** lists every flight. Sort by date, flight number, route, aircraft, block time, fuel
  burn or landing score.
- **Landings** lists every touchdown separately, including circuits and touch-and-goes. Each one is
  labelled by airfield and attempt (`EGLL 1`, `EGLL 2`). Sort by date, airport and runway, aircraft,
  touchdown rate, G-force or score.

![The Logbook](images/logbook-list.png)

## A flight's page

Click a flight to see:

![A flight's page with its landing report and track](images/logbook-detail.png)

- aircraft, date, **block time** (off-blocks to on-blocks), **air time**, fuel burned and planned;
- the route you flew on a map, against the planned route (a great-circle line if there was no plan);
- altitude and speed charts across the flight, and planned versus actual fuel;
- the **landing report** (below);
- **Ground services**: GSX receipts for this flight, if that's switched on;
- **View OFP PDF** for SimBrief's flight plan;
- **Add to fleet** for a free flight flown in an aircraft that isn't in your fleet yet;
- **Clean up track**, if a resumed flight left odd points in its track;
- **Fill gaps from the flight plan**, if the recording stopped for a while (WingLog closed, or the disk was full). It draws the
  missing stretch along the flight's flight plan, as a dashed line apart from the blue line that was recorded, and says how many
  nautical miles of it are estimated. It needs the flight to have a flight plan from SimBrief, and both ends of the gap to lie near
  it. The recorded track itself is never changed, and the same button then reads **Remove estimated stretches**;
- **Delete flight**. If it was the aircraft's most recent flight, WingLog also asks where the aircraft should be parked: keep it where it is now, or move it back to where it was before this flight.

## The landing report

For each touchdown: touchdown rate, G-force, pitch, bank, crab, airspeed and ground speed, headwind
and crosswind, the runway, **distance from threshold** and **centreline offset**, with a diagram of
where on the runway you touched down. Landings at airfields missing from WingLog's built-in list
(scenery add-ons, closed airports) are looked up from the sim itself.

### Landing score

Each landing gets a score out of 100. The score is kept with the landing, and worked out again if
something it depends on changes, such as the aircraft's type. A landing that hasn't been scored shows
a dash in the lists and **Not scored yet** on its landing card. With
[two computers](09-two-computers.md), the sim PC does the scoring and the second computer shows its
scores.

**Score breakdown** shows exactly where points went:

| Category | Points |
|---|---|
| Touchdown rate | 25 |
| Distance from the aiming point | 20 |
| G-force | 15 |
| Centreline offset | 10 |
| Pitch | 10 |
| Bank | 10 |
| Crab | 10 |

Each category scores full marks near its ideal and loses points faster the further off it is. The
ideal touchdown rate depends on the aircraft's size (a light aircraft, a medium jet and a heavy are
judged differently). **What's ideal for …?** in the breakdown shows the targets.

Going past a safe limit in any category (a very hard touchdown, a big bank angle, landing far down
the runway) adds a separate **Dangerous** penalty on top, so an unsafe landing can't score well just
because everything else was tidy. A **Firm** or **Hard** badge marks rougher landings in the lists.

## Importing an existing logbook

**Settings → Import and export → Logbook → Import** reads WingLog's own exports and SimToolkitPro CSV files.
Imported flights have no recorded track, so their map shows a great-circle line.
