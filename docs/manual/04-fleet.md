# Fleet

The Fleet page lists your aircraft. Sort it by registration, type, operator, location, hours or
number of flights by clicking a column heading. **Active** and **Retired** aircraft have their own
tabs.

![The Fleet page](images/fleet.png)

## Adding an aircraft

1. Choose **New aircraft**.
2. Enter the registration and the ICAO type (for example `A359`).
3. Press **Look up** to fill in the real-world type, operator and a photo from a public registration
   database. Anything it fills in can still be edited.
4. Optionally choose your own **Photo** (see below).
5. Optionally pick the aircraft's **SimBrief profile** (see below), then save.

The **Location** column shows where each aircraft is, updated when a flight ends there.

On a [second computer](09-two-computers.md), an aircraft you add reaches the sim PC once the two are
paired. If the sim PC already has that registration, the two become one aircraft and the sim PC's details are kept; an aircraft it
had retired or replaced stays that way.

## Where the photos come from

**Look up** fetches the newest photo of the aircraft from [Planespotters.net](https://www.planespotters.net), which WingLog shows first. The
photographer is named under it, and the photo and the name link to its page on Planespotters.net, which opens in your browser. If Planespotters
has none, WingLog uses the photo from airport-data.com instead, which is often older. Your own photo, if you add one (below), is shown before both.

## Photos for aircraft you added earlier

Aircraft you looked up in an earlier version have only a small, often old photo. The first time WingLog starts after updating, it quietly
fetches the newer photos for each of them, about one aircraft a second, so there is nothing to press. If you are offline at that moment it
tries again the next time you start WingLog.

## Your own photo

The photo from **Look up** can be old, and some aircraft have none. To use your own, edit the aircraft and press **Choose your own photo…**,
then pick a JPEG or PNG. WingLog shrinks it to fit and keeps it with the aircraft, so it needs no file left in place and works on every
device you sync. Your photo is shown instead of the looked-up ones, with no credit line. **Remove my photo** brings the looked-up one back.

## The aircraft page

Click an aircraft to see:

- its photo, shown large across the top, then its airline, current airport, total hours, number of flights and last flight;
- **Last parked** stand: when a flight ends at a gate, WingLog notes which stand you parked at, and
  shows it here and in Dispatch so you can start your next flight from the same gate;
- **SimBrief profile**: the SimBrief airframe Dispatch uses for this aircraft;
- **Landing history** and **Flights**: click a flight to open it in the Logbook.

## SimBrief profiles

A SimBrief airframe holds an aircraft's real weights, engines and performance. Without one, SimBrief
uses its own default for the type, which is usually close but can be off on weights, and so on fuel.

On the edit page you can pick a profile from SimBrief's community airframe list, which shows the
developer and simulator each one was made for. If you plan a flight with a custom airframe that isn't
saved to the aircraft yet, Dispatch offers **Save this airframe**.

## Retiring, replacing and deleting

- **Retire** moves an aircraft to the Retired tab. Its flight history is kept, it just can't be
  picked for new flights. **Un-retire** brings it back.
- **Replace…** is for the same physical airframe changing registration or livery: it moves the
  flight history onto another fleet aircraft and retires the old one. It can't be undone from the
  app.
- **Delete** removes the aircraft for good.

To bring in an existing fleet, use **Settings → Import and export → Fleet → Import**.

## Your own airlines

You can run your own airlines, each with its own fleet, schedule and logbook. Aircraft that belong to no airline are in your
**Personal** fleet; every aircraft starts there.

Along the top of Fleet, **All** shows every aircraft, **Personal** your own, and each airline has its own page with its mark and the
number of aircraft in it.

- **New airline** asks for a name, the ICAO and IATA codes, a callsign, a hub airport and a colour: one of eight, or your own with
  **Custom colour**. Choose a picture for the airline's
  mark (the whole picture is fitted into a square, with nothing cut off), or use its IATA code on the colour. If a code is also a real
  airline's, WingLog tells you; you can still use it.
- **Edit airline** on an airline's page changes any of these.
- **Move aircraft here…** brings aircraft into the airline. You can also set an aircraft's **Fleet** on its edit page. Flights already
  flown stay with the airline they were flown for.
- **Delete airline** removes the airline and its scheduled flights. Its active aircraft go back to Personal, retired unless you tick
  **Keep aircraft active in Personal**. Past flights keep the airline's name.

The **Operator** on an aircraft is what SimBrief gets as the airline. It is separate from the airline the aircraft belongs to in
WingLog.
