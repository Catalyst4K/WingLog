# First launch

The first time you start WingLog, a short setup walks you through the settings that matter. Every
step is optional: **Next** moves on without changing anything, and closing the window at any point
finishes the setup. You can run it again any time from **Settings → About and updates → Run setup again**.

![The first-launch setup](images/setup-welcome.png)

| Step | What you choose |
|---|---|
| Welcome | Nothing to set. A reminder that WingLog is for simulation only. |
| SimBrief | Your SimBrief username (your Navigraph alias), so Dispatch can fetch your flight plans. |
| Language and units | App language, map language, and units for weights, altitudes, wind and landing distances. |
| Add-ons | GSX ground services, GSX Remote Control and BeyondATC, each on or off. |
| Tracking | Whether WingLog starts and finishes tracking flights by itself. |
| Updates | Whether WingLog checks for new versions. |
| Done | Nothing to set. |

## If you use WingLog on two computers

On a PC, a new install first asks **Which computer is this?**

- **This PC runs the sim** is already chosen: the setup carries on as above.
- **This computer connects to the sim PC** is for a second computer. Choose it and press
  **Restart WingLog**. WingLog starts again with a shorter setup.

The second computer (a Mac, or a PC set to connect) is not asked about add-ons or tracking, which
belong to the sim PC. Its setup ends by opening **Connect to a sim PC**, where you type the
address and code the sim PC shows. Your fleet and logbook arrive from the sim PC once you've
paired, so there's no need to add or import them on the second computer: until then its empty
**Fleet** and **Logbook** offer **Connect to a sim PC**. You can still add an aircraft there with
**New aircraft**, and it reaches the sim PC once you've paired.

You can change which computer this is later, under **Settings → Devices → This computer**. Pairing and
using the two together is covered in [WingLog on two computers](09-two-computers.md).

## About the add-ons step

WingLog looks for GSX's receipts folder and checks whether BeyondATC is running, and tells you what
it found. It never switches an add-on on by itself: each one stays off until you choose **On**.

![The add-ons step: each add-on stays off until you turn it on](images/setup-addons.png)

- **GSX ground services** attaches GSX Pro's service receipts to your flights in the Logbook.
- **GSX Remote Control** adds a **Ground services** page for running GSX's menu from inside WingLog.
- **BeyondATC** adds a **BeyondATC** page, fills in your procedures from clearances, draws your taxi
  route and can request step climbs.

## Upgrading from an earlier version

If you already have aircraft or flights, the setup doesn't appear. Instead, a short note lists
what's new, and everything else stays as you had it. Run the setup from **Settings → About and updates** if you
want to go through it anyway.
