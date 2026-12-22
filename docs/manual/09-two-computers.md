# WingLog on two computers

You can use WingLog on a second computer as well as on the one that runs the sim: a Mac, or another
Windows PC, on the same home network. The second computer is the whole app, with its own copy of your
fleet and logbook, and it shows your flight live. Nothing goes over the internet and no account is
needed.

In this chapter and in the app, the **sim PC** is the computer that runs Microsoft Flight Simulator.
It talks to the sim, records your flights and runs GSX and BeyondATC.

| Setup | How it works |
|---|---|
| **One computer** | What you get without doing anything. Skip this chapter. |
| **Two computers** | WingLog runs on the sim PC and on the second computer. Plan and follow a flight on either; both keep the same logbook and fleet. |
| **Sim PC in the background** | As above, with the sim PC's WingLog in the tray by the clock, with no window, so the second computer is the one you look at. |

## Before you start

- Install WingLog on both computers, and keep them on the **same version**.
- Put both on the **same home network** (not a guest network).
- The sim PC must be a Windows PC. Each second computer connects to one sim PC.

## Installing on a Mac

1. From WingLog's GitHub releases page, download `WingLog-<version>-mac-arm64.dmg` for a Mac with
   Apple silicon, or `WingLog-<version>-mac-x64.dmg` for a Mac with an Intel processor.
2. Open it and drag **WingLog** into **Applications**.
3. Open WingLog. If macOS says it can't open it because it can't check the app, open **System
   Settings → Privacy & Security**, scroll to **Security** and press **Open Anyway**. The button is
   there for about an hour after you try to open WingLog. You may need to do this again after
   installing a new version.

On a Mac, closing the window leaves WingLog running and connected; click its Dock icon to bring the
window back. Press **Cmd+Q** to quit.

On a second Windows PC, install WingLog as described in
[Installing and updating](02-installing.md).

## Connecting the two

First tell the second computer what it is. A Mac already knows. On a new Windows install, choose
**This computer connects to the sim PC** in the [first-launch setup](03-first-launch.md). On a PC
that already runs WingLog, open **Settings → Devices**, press **Add a device**, choose **Use another
PC's sim**, then **Restart now**. WingLog won't restart while a flight is planned or being tracked.

A PC set to connect can be changed back under **Settings → Devices → This computer**, which takes
effect the next time WingLog starts.

Then pair them:

1. On the **sim PC**, open **Settings → Devices**, press **Add a device** and choose **Another
   computer with WingLog**. It shows an address and a six-digit code. If Windows asks whether to let
   WingLog through its firewall, choose **Allow**; if your home network is set to **Public**, allow
   Public networks too, or set the network to Private.
2. On the **second computer**, **Connect to a sim PC** opens by itself when you finish the setup,
   or after **Restart now**. Any other time, open **Settings → Devices** and press **Add a device**.
3. Type the address exactly as shown, including the number after the colon (for example
   `192.168.1.20:8765`), then the code, and press **Connect**. If a Mac asks whether WingLog may find
   devices on your local network, choose **Allow**: without it, the two can't connect.
4. When it says **Connected to the sim PC**, press **Done**.

The code works once and closes after 5 minutes, or after five wrong tries. Press **New code** for
another.

The two computers talk over an encrypted connection, and the second one remembers the sim PC, so this
is only done once. To undo it, press **Forget** on the second computer, or **Remove** beside it under
**Paired with this PC** on the sim PC.

## What happens after pairing

- Your fleet, airlines, schedule and logbook arrive from the sim PC, with each finished flight's
  track following behind. A large logbook takes a little while the first time.
- If you haven't set them on the second computer, it takes the sim PC's SimBrief username and units,
  this once.
- From then on the two keep each other up to date, within a few seconds while connected. When they
  aren't, each carries on by itself and they catch up when they next connect.
- If you change the same flight or aircraft on both while they're apart, the later change to each
  detail is the one kept.

There's no need to import your fleet on the second computer: it arrives by itself. You can add an
aircraft there with **New aircraft**, before or after pairing, and it reaches the sim PC (**New
airline** appears once the computer is paired). If the second computer already has aircraft and
flights of its own, pairing adds them to the sim PC's too (two aircraft with the same registration
become one), and from then on deleting something on either computer deletes it on both.

Each computer keeps its own language, theme, units, **Flight times** choice and Navigraph login.
Changing one of these on either computer doesn't change the other.

## The light at the top

On the second computer the top-right corner reads **Sim PC**, with a light:

| Light | Meaning |
|---|---|
| Off | No sim PC is paired. |
| Red | Not connected to the sim PC. **Settings → Devices** says why. |
| Amber | Connected to the sim PC, but its sim isn't running. |
| Green | Connected to the sim PC and its sim. |

On the sim PC, **Settings → Devices** lists each paired computer with a green light while it is
connected, or **Asleep** when it has gone to sleep. A second computer that sleeps reconnects as soon
as it wakes.

## Flying from the second computer

- **Plan** in Dispatch on either computer. Pressing **Fly** on the second computer sends the flight
  to the sim PC, which records it. The sim PC's **Start tracking automatically** and **Finish flights
  automatically** settings apply; they're shown under **Settings → General** and are changed on the
  sim PC.
- **Track** shows the flight live, with the same **Start tracking**, **Finish & save** and **Cancel
  flight** buttons. They act on the sim PC's flight.
- **Free flight** works while the sim PC's sim is running, unless a flight is already planned or
  being tracked there.
- **Procedures** you choose are used by the sim PC too.
- **Ground services** and **BeyondATC** appear when they're on at the sim PC, and their buttons act
  there. So do **GSX routines**, which you can also edit on either computer.
- **File on VATSIM** or **IVAO** opens in the second computer's own browser. The network is the one
  chosen on the sim PC.

If the sim PC can't be reached, **Fly**, **Start tracking** and the other flight buttons say so and
change nothing.

## With and without the sim PC

| On the second computer | Without the sim PC connected |
|---|---|
| Home, Fleet, Schedule, Logbook | Work. Changes are passed on when you reconnect. |
| Dispatch: fetching a plan and weather | Works, with an internet connection. |
| Procedures, taxi chart, airport data | Need the sim PC, apart from what it has already sent. |
| Track, live traffic and ATC, Ground services, BeyondATC, flying | Need the sim PC. |

Phones and tablets ([Second screen](09-second-screen.md)) pair with the sim PC, not with the second
computer. The settings for GSX, ATC, the online network and navigation data are on the sim PC only.

## Landing scores

The sim PC works out each landing's score, so both computers show the same one. A landing whose
score hasn't arrived yet shows a dash, and **Not scored yet** on its landing card. If it stays that
way, check that both computers are on the same version and connected.

## Running the sim PC in the background

On the sim PC, under **Settings → General → Window**:

- **Run in the background**: WingLog starts in the tray with no window, and carries on recording
  flights and serving your other computers. Click the tray icon to open it; right-click it for
  **Quit WingLog**.
- **Start with Windows**: starts WingLog when you sign in. Offered on an installed copy.

Closing the window still quits WingLog; minimise it to keep it running.

## Updating

Each computer updates itself separately. A Windows PC installs updates as described in
[Installing and updating](02-installing.md). On a Mac, the update banner's **Download** button opens
the release page: download the new `.dmg`, quit WingLog and drag it into **Applications** again.

If one computer is updated and the other isn't, they may stop keeping in step. **Settings →
Devices** on both then says which one to update. Until you do, new flights don't reach the second
computer, so it can't show them live, and **Fly** and the other flight buttons on it don't work.

## If they won't connect

- Check both are on the same home network, not a guest network, and that the sim PC's **Settings →
  Devices → Computers** is **On**.
- Check the sim PC's firewall allows WingLog (see [Troubleshooting](13-troubleshooting.md)).
- On a Mac, open **System Settings → Privacy & Security → Local Network** and check **WingLog** is
  switched on.
- Your router may have given the sim PC a new address. On the second computer, open **Settings →
  Devices**, press **Change address** and enter the address the sim PC shows now. The pairing is kept.
- **Certificate changed** means whatever answered at that address doesn't have the sim PC's security
  certificate from when you paired. That is expected if WingLog on the sim PC was reinstalled or its
  data reset: pair again. If neither happened, check what else is on your network before pairing.
