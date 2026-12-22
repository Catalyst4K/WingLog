# Schedule

The Schedule lists flights you plan to fly, soonest first, grouped by day, with each flight's distance in nautical miles. Times and
days are in UTC. The card at the top says how many there are and how long until the next one leaves. Along the top, choose **All**,
**Personal** or one of your airlines ([Fleet](04-fleet.md)).

## Adding a flight

Choose **Add a flight**, then the aircraft, the departure and destination airports, a flight number, the date and the departure time
(**Out (UTC)**, as 14:20 or 1420), and press **Add to schedule**. Type the number alone: WingLog shows it with the airline's ICAO code. If the aircraft won't be at the departure airport by then (going by its previous scheduled flight, or else where it is
now), the row says where it is expected.

WingLog fills in the departure airport with where the aircraft is expected at that time, and follows the aircraft and time you choose.
Once you type your own, it stays.

Point at a row for **Fly now** and the **⋯** menu, which has **Edit…** and **Delete**. In a narrow window or on a touch screen they are
always there.

## Flying it

**Fly now** opens Dispatch with the aircraft, airports, flight number and departure time filled in, ready to plan in SimBrief. If
Dispatch already holds a plan, WingLog says which and asks before replacing it.

A plan you make on SimBrief's own site and load with **Fetch latest OFP** stays with the scheduled flight when it is for the same airports
and you keep the same aircraft.

The row then follows the flight:

- **In Dispatch** once you press Fly in Dispatch, with **Open Dispatch**;
- **Flying** while the flight is tracked, with **Open Track**;
- the flight leaves the Schedule when it is saved to the Logbook.

If you cancel the flight in Dispatch, **Fly now** comes back. A flight whose departure time has passed stays on the Schedule, marked
**Overdue**, until you fly, edit or delete it. Retiring or deleting an aircraft removes its scheduled flights.

On a second computer, a row can say **Waiting for flight to sync** for a moment while the flight arrives from the other computer.

Home shows the next flight on the schedule.
