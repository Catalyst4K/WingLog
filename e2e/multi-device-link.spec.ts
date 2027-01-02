import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { freePort, switchPhonesOn } from './lan-device'
import { FakeGsxRemoteServer, VHHH_BOOT_SNAPSHOT } from './gsx-remote-server'
import { clickThatQuits } from './click-that-quits'
import { mainLogPath } from './launch-app'
import { launchMultiDeviceApp as launchApp, skipWithoutMultiDevice } from './multi-device-build'

// A client checks the sim PC's certificate (winglog-backend's docs/plans/security-audit-v2.md, step 22, and docs/plans/devices-page.md): a pairing
// by address and code takes the certificate the sim PC shows and pins it, so a different sim PC on the same address later ends in
// "certificate changed" and is never sent the token.
test('a client pins the sim PC’s certificate when it pairs by address and code, and refuses another one afterwards', async () => {
  test.setTimeout(120_000)
  const clientDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-client-'))
  const port = await freePort()
  /** Switches the twins' side on at a host, on the test's port, and opens a pairing code. */
  const openTwinPairing = (page: Awaited<ReturnType<typeof launchApp>>['window']) =>
    page.evaluate(async (lanPort) => {
      const api = window.winglog
      await api.lanSetSettings({ twinEnabled: true, port: lanPort })
      const status = await api.lanStartPairing('twin')
      return { pin: status.twinCertificate ?? '', code: status.twinPairing?.code ?? '' }
    }, port)
  try {
    const setup = await launchApp({ userDataDir: clientDir })
    try {
      const capabilities = await setup.window.evaluate(() => window.winglog.appGetCapabilities())
      skipWithoutMultiDevice(capabilities.multiDevice)
      await setup.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
    } finally {
      await setup.cleanup()
    }

    const address = `127.0.0.1:${port}`
    // The client closes before the sim PC each time: a sim PC closed while a twin is still connected leaves its data folder locked.
    /** The pin of the certificate the client paired with. */
    let pinned = ''
    const host = await launchApp({ env: { WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' } })
    try {
      const { pin, code } = await openTwinPairing(host.window)
      pinned = pin
      expect(pin).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(code).toMatch(/^\d{6}$/)
      const client = await launchApp({ userDataDir: clientDir })
      try {
        await expect(client.window.getByText('No sim PC paired')).toBeAttached()
        await client.window.evaluate(([a, c]) => window.winglog.hostLinkPair(a, c), [address, code] as const)
        await expect(client.window.getByText(/^Connected to the sim PC/)).toBeAttached({ timeout: 15_000 })
        const paired = await host.window.evaluate(() => window.winglog.lanGetStatus())
        expect(paired.devices).toHaveLength(1)
        expect(paired.devices[0]).toMatchObject({ kind: 'twin', connected: true })

        // The sim PC moves: Change address finds it with the same token and certificate, no new code. Then back, for what follows.
        for (const next of [await freePort(), port]) {
          await host.window.evaluate((lanPort) => window.winglog.lanSetSettings({ port: lanPort }), next)
          await client.window.evaluate(
            (moved) => window.winglog.hostLinkChangeAddress(moved),
            `127.0.0.1:${next}`
          )
          await expect
            .poll(() => client.window.evaluate(() => window.winglog.hostLinkGetStatus()), { timeout: 30_000 })
            .toMatchObject({ state: 'connected', address: `127.0.0.1:${next}`, paired: true })
        }
        expect((await host.window.evaluate(() => window.winglog.lanGetStatus())).devices).toHaveLength(1)
      } finally {
        await client.cleanup()
      }
    } finally {
      await host.cleanup()
    }

    // Another WingLog (its own data folder, so its own certificate) on the same address: the client, started again with the pin it stored,
    // refuses it before sending its token.
    const impostor = await launchApp({ env: { WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' } })
    try {
      // A different certificate: the pin the client keeps does not match it.
      const { pin: impostorPin } = await openTwinPairing(impostor.window)
      expect(impostorPin).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(impostorPin).not.toBe(pinned)
      const client = await launchApp({ userDataDir: clientDir })
      try {
        await expect
          .poll(() => client.window.evaluate(async () => (await window.winglog.hostLinkGetStatus()).state), {
            timeout: 30_000
          })
          .toBe('certificate-changed')
        // The header says it in words too (what a screen reader reads), not a raw key.
        await expect(client.window.getByText('Sim PC: certificate changed')).toBeAttached()
      } finally {
        await client.cleanup()
      }
    } finally {
      await impostor.cleanup()
    }
  } finally {
    rmSync(clientDir, { recursive: true, force: true })
  }
})

// Settings → Devices on both computers (winglog-backend's docs/plans/devices-page.md): a Windows PC that is a sim PC chooses Add a device →
// Use another PC's sim → Restart now (in a test it only quits, WINGLOG_E2E_NO_RELAUNCH), and its next start opens Connect to a sim PC; it
// types the address and code the real sim PC's Add a device → Another computer with WingLog shows, and both say it paired.
test('a computer pairs with the sim PC through Add a device on both sides, after Use another PC’s sim', async () => {
  test.setTimeout(120_000)
  const clientDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-client-'))
  const port = await freePort()
  try {
    const first = await launchApp({ userDataDir: clientDir })
    try {
      const capabilities = await first.window.evaluate(() => window.winglog.appGetCapabilities())
      skipWithoutMultiDevice(capabilities.multiDevice)
      await first.window.getByRole('tab', { name: 'Settings' }).click()
      await first.window.getByRole('tab', { name: /^Devices/ }).click()
      await first.window.getByRole('button', { name: 'Add a device' }).click()
      const dialog = first.window.getByRole('dialog')
      await dialog.getByRole('button', { name: /Use another PC’s sim/ }).click()
      // Nothing changes until Restart now.
      expect(await first.window.evaluate(() => window.winglog.settingsGetRunMode())).not.toBe('client')
      await clickThatQuits(first.app, dialog.getByRole('button', { name: 'Restart now' }))
    } finally {
      await first.cleanup()
    }

    const host = await launchApp({ env: { WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' } })
    try {
      await switchPhonesOn(host.window, port)
      await host.window.getByRole('button', { name: 'Add a device' }).click()
      const offer = host.window.getByRole('dialog')
      await offer.getByRole('button', { name: /Another computer with WingLog/ }).click()
      await expect(offer.getByText('Computers are now on.')).toBeVisible()
      const address = `127.0.0.1:${port}`
      await expect(offer.getByText(address, { exact: true })).toBeVisible()
      const code =
        (await offer
          .locator('[aria-label]')
          .filter({ hasText: /^\d{6}$/ })
          .textContent()) ?? ''
      expect(code).toMatch(/^\d{6}$/)

      const client = await launchApp({ userDataDir: clientDir })
      try {
        // The start after the switch opens Settings → Devices on Connect to a sim PC by itself.
        const connect = client.window.getByRole('dialog')
        await expect(connect.getByRole('heading', { name: 'Connect to a sim PC' })).toBeVisible({
          timeout: 15_000
        })
        await connect.getByRole('textbox', { name: 'Address' }).fill(address)
        await connect.getByRole('textbox', { name: 'Pairing code' }).fill(code)
        await connect.getByRole('button', { name: 'Connect' }).click()
        await expect(connect.getByText('Connected to the sim PC')).toBeVisible({ timeout: 15_000 })
        await connect.getByRole('button', { name: 'Done' }).click()
        await expect(connect).toHaveCount(0)

        // The sim PC's dialog says which computer paired, and its list shows it connected.
        await expect(offer.getByText(/ is paired$/)).toBeVisible({ timeout: 15_000 })
        await offer.getByRole('button', { name: 'Done' }).click()
        const list = host.window.locator('section', {
          has: host.window.getByRole('heading', { name: 'Paired with this PC' })
        })
        await expect(list.getByText('Computer', { exact: true })).toBeVisible()
        await expect(list.getByText('Connected', { exact: true })).toBeVisible()

        // The client's computer goes to sleep and says so; on waking it reconnects at once (winglog-backend's docs/plans/v2-polish.md,
        // step 6). The events are the ones Electron raises for a real sleep and wake, raised here by hand.
        await client.app.evaluate(({ powerMonitor }) => void powerMonitor.emit('suspend'))
        await expect(list.getByText('Asleep', { exact: true })).toBeVisible({ timeout: 10_000 })
        await client.app.evaluate(({ powerMonitor }) => void powerMonitor.emit('resume'))
        await expect(list.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 })
        // The request was used once: asked again, this run says no.
        expect(await client.window.evaluate(() => window.winglog.appTakeOpenConnectOnStart())).toBe(false)
      } finally {
        await client.cleanup()
      }
    } finally {
      await host.cleanup()
    }
  } finally {
    rmSync(clientDir, { recursive: true, force: true })
  }
})

// Part 2 of winglog-backend's docs/plans/multi-device.md, through two real launched apps on loopback: a host replaying a recorded flight and
// serving its second screen, and a client that pairs with it and follows its live data. In a build made with
// WINGLOG_MULTI_DEVICE=0 the run mode cannot be chosen, and the test fails under `npm run test:e2e` (see multi-device-build.ts).
test('a client pairs with the host by address and code, follows its sim and keeps the link across a restart', async () => {
  // Four launches and a sync each way: more than the default 30 s on CI's software rendering.
  test.setTimeout(120_000)
  const clientDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-client-'))
  const hostDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-host-'))
  const fixture = join(process.cwd(), 'src/main/tracking/__fixtures__/short-hop-egll-egcc.ndjson')
  const port = await freePort()
  const gsx = await FakeGsxRemoteServer.start()
  try {
    // The client's first launch only chooses the client run mode, which applies from the next launch.
    const setup = await launchApp({ userDataDir: clientDir })
    try {
      const capabilities = await setup.window.evaluate(() => window.winglog.appGetCapabilities())
      skipWithoutMultiDevice(capabilities.multiDevice)
      await setup.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
    } finally {
      await setup.cleanup()
    }

    const host = await launchApp({
      userDataDir: hostDir,
      env: {
        WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1',
        // BeyondATC is switched on at this host below: aim it at a port nothing listens on, never at a real BeyondATC that may be running.
        WINGLOG_E2E_BEYONDATC_PORT: String(await freePort()),
        WINGLOG_E2E_FIXTURE: fixture,
        WINGLOG_E2E_REPLAY_MODE: 'paced',
        // Held until the first flight is started below, so nothing starts one by itself first; then about 200 seconds of flight, so it is
        // still playing when the last one is started, however slow the runner (the test's limit is 120).
        WINGLOG_E2E_REPLAY_HOLD: '1',
        WINGLOG_E2E_REPLAY_SPEED: '20'
      }
    })
    try {
      const code = await host.window.evaluate(async (lanPort) => {
        const api = window.winglog
        // Another WingLog pairs as a twin: its own switch and its own code, with the second screen left off.
        await api.lanSetSettings({ twinEnabled: true, port: lanPort })
        return (await api.lanStartPairing('twin')).twinPairing?.code ?? ''
      }, port)
      expect(code).toMatch(/^\d{6}$/)

      // The host has an aircraft before the client ever connects; the client will make one of its own.
      await host.window.evaluate(() =>
        window.winglog.aircraftCreate({ registration: 'G-HOST', icaoType: 'A320' })
      )
      // The sim PC's own SimBrief username and units, which a computer takes when it pairs.
      await host.window.evaluate(async () => {
        await window.winglog.settingsSetSimbriefUsername('example-pilot')
        await window.winglog.settingsSetWeightUnit('kg')
      })

      // BeyondATC and GSX are switched on at the host: their tabs follow on the client once it is connected.
      await host.window.evaluate(() =>
        window.winglog.settingsSetBeyondAtc({ enabled: true, host: '127.0.0.1' })
      )
      await host.window.evaluate(
        (gsxPort) => window.winglog.settingsSetGsxRemote({ enabled: true, host: '127.0.0.1', port: gsxPort }),
        gsx.port
      )
      await gsx.waitForConnection()
      gsx.sendSnapshot(VHHH_BOOT_SNAPSHOT)

      const client = await launchApp({ userDataDir: clientDir })
      try {
        await expect(client.window.getByText('No sim PC paired')).toBeAttached()
        // An address that is not on the home network is refused, and nothing is opened.
        await expect(
          client.window.evaluate(() => window.winglog.hostLinkPair('example.com:5051', '123456'))
        ).rejects.toThrow()
        // Nor is a name, the sim PC's own included: pairing is by the address in numbers.
        await expect(
          client.window.evaluate(
            (lanPort) => window.winglog.hostLinkPair(`localhost:${lanPort}`, '123456'),
            port
          )
        ).rejects.toThrow()

        await client.window.evaluate(([address, pairing]) => window.winglog.hostLinkPair(address, pairing), [
          `127.0.0.1:${port}`,
          code
        ] as const)
        await expect(client.window.getByText(/^Connected to the sim PC/)).toBeAttached({ timeout: 15_000 })
        await expect
          .poll(
            () =>
              client.window.evaluate(async () => [
                await window.winglog.settingsGetSimbriefUsername(),
                await window.winglog.settingsGetWeightUnit()
              ]),
            { timeout: 15_000 }
          )
          .toEqual(['example-pilot', 'kg'])
        await expect(client.window.getByRole('tab', { name: 'BeyondATC' })).toBeVisible({ timeout: 15_000 })
        // The add-on pages open on the client (one that gets nothing for a lookup used to fall over), with the routine editor: routines are rows that sync.
        await client.window.getByRole('tab', { name: 'Ground services' }).click()
        await expect(client.window.getByRole('button', { name: 'Departure', exact: true })).toBeVisible({
          timeout: 15_000
        })
        await expect(client.window.getByRole('button', { name: 'New routine' })).toBeVisible()
        await expect(client.window.getByText('Something went wrong')).toHaveCount(0)
        await client.window.getByRole('tab', { name: 'BeyondATC' }).click()
        await expect(client.window.getByRole('textbox', { name: 'COM1 frequency' })).toBeVisible()
        await expect(client.window.getByText('Something went wrong')).toHaveCount(0)
        // The fleets come level: the host's aircraft reaches the client, and the client's reaches the host (LAN sync, both ways).
        await expect
          .poll(
            () =>
              client.window.evaluate(async () =>
                (await window.winglog.aircraftList()).map((a) => a.registration)
              ),
            {
              timeout: 20_000
            }
          )
          .toContain('G-HOST')
        await client.window.evaluate(() =>
          window.winglog.aircraftCreate({ registration: 'G-MACX', icaoType: 'B738' })
        )
        await expect
          .poll(
            () =>
              host.window.evaluate(async () =>
                (await window.winglog.aircraftList()).map((a) => a.registration)
              ),
            {
              timeout: 20_000
            }
          )
          .toContain('G-MACX')
        expect(await client.window.evaluate(() => window.winglog.hostLinkGetStatus())).toMatchObject({
          sync: { state: 'idle' }
        })

        // The client's airline and assignment travel with the scheduled flight, then the host's edit and deletion travel back.
        await client.window.evaluate(async () => {
          const api = window.winglog
          const airline = await api.fleetAirlineSave({ name: 'Twin Atlantic' })
          const plane = (await api.aircraftList()).find((a) => a.registration === 'G-MACX')!
          await api.aircraftUpdate({ id: plane.id, airlineId: airline.id })
          await api.scheduleSave({
            aircraftId: plane.id,
            depIcao: 'EGLL',
            arrIcao: 'EGCC',
            scheduledOutUtc: '2031-04-05T07:30:00.000Z'
          })
        })
        await expect
          .poll(
            () =>
              host.window.evaluate(async () => {
                const api = window.winglog
                const airline = (await api.fleetAirlines()).find((a) => a.name === 'Twin Atlantic')
                const plane = (await api.aircraftList()).find((a) => a.registration === 'G-MACX')
                return (
                  !!airline &&
                  plane?.airlineId === airline.id &&
                  (await api.scheduleList()).some((row) => row.aircraftId === plane.id)
                )
              }),
            { timeout: 20_000 }
          )
          .toBe(true)
        await host.window.evaluate(async () => {
          const api = window.winglog
          const existing = (await api.scheduleList()).find(
            (row) => row.depIcao === 'EGLL' && row.arrIcao === 'EGCC'
          )!
          await api.scheduleSave({ ...existing, flightNumber: '123' }, existing.id)
        })
        await expect
          .poll(
            () =>
              client.window.evaluate(async () =>
                (await window.winglog.scheduleList()).map((row) => row.flightNumber)
              ),
            { timeout: 20_000 }
          )
          .toContain('123')
        await host.window.evaluate(async () => {
          const api = window.winglog
          const airline = (await api.fleetAirlines()).find((a) => a.name === 'Twin Atlantic')!
          await api.fleetAirlineDelete(airline.id, true)
        })
        await expect
          .poll(
            () =>
              client.window.evaluate(async () => {
                const api = window.winglog
                return [
                  (await api.fleetAirlines()).some((a) => a.name === 'Twin Atlantic'),
                  (await api.scheduleList()).some((row) => row.flightNumber === '123')
                ]
              }),
            { timeout: 20_000 }
          )
          .toEqual([false, false])

        // A GSX routine made on the client reaches the host, and one edited on the host comes back: they are rows that sync like the logbook.
        const cabinTurn = {
          id: 'cabin-turn',
          name: 'Cabin turn',
          stages: [{ services: ['Cleaning', 'Water'], startsWhen: [] }],
          answerGsxChoice: true,
          fuel: 'ask'
        }
        await client.window.evaluate((routine) => window.winglog.gsxRoutinesSave(routine), cabinTurn as never)
        await expect
          .poll(
            () =>
              host.window.evaluate(async () => (await window.winglog.gsxRoutinesList()).map((r) => r.name)),
            { timeout: 20_000 }
          )
          .toContain('Cabin turn')
        await host.window.evaluate((routine) => window.winglog.gsxRoutinesSave(routine), {
          ...cabinTurn,
          name: 'Cabin turn (PC)'
        } as never)
        await expect
          .poll(
            () =>
              client.window.evaluate(async () => (await window.winglog.gsxRoutinesList()).map((r) => r.name)),
            { timeout: 20_000 }
          )
          .toContain('Cabin turn (PC)')
        // The host's own window is told when the client changes something there, since it did not make the change itself.
        await host.window.evaluate(() => {
          const counter = window as unknown as { __dataChanged: number }
          counter.__dataChanged = 0
          window.winglog.onDataChanged(() => (counter.__dataChanged += 1))
        })
        // A flight is planned on the client and flown on the host, where the sim is: Fly sends it across, Start tracks it there, Finish ends it.
        const planned = await client.window.evaluate(async () => {
          const aircraft = (await window.winglog.aircraftList()).find((a) => a.registration === 'G-HOST')
          return window.winglog.flightCreate({
            aircraftId: aircraft?.id ?? 0,
            depIcao: 'EGLL',
            arrIcao: 'EGCC',
            flightNumber: 'MAC1'
          })
        })
        await expect
          .poll(
            () =>
              host.window.evaluate(async () =>
                (await window.winglog.flightList())
                  .filter((f) => f.status === 'planned')
                  .map((f) => f.flightNumber)
              ),
            { timeout: 30_000 }
          )
          .toEqual(['MAC1'])
        await expect
          .poll(
            () => host.window.evaluate(() => (window as unknown as { __dataChanged: number }).__dataChanged),
            {
              timeout: 10_000
            }
          )
          .toBeGreaterThan(0)
        // A procedure chosen on the client for the planned flight reaches the host by sync, and the host's box and its planned route follow (F3, step 1a):
        // the choice is on the flight's row, which the host's procedure store used to read only when the flight changed.
        await client.window.evaluate(() =>
          window.winglog.trackingSetProcedureSelection({
            departureRunway: null,
            sidIdent: 'BPK7F',
            sidTransition: null,
            starIdent: null,
            starTransition: null,
            approachIdent: null,
            approachTransition: null,
            arrivalIcao: null
          })
        )
        await expect
          .poll(
            () =>
              host.window.evaluate(
                async () => (await window.winglog.trackingGetProcedureSelection())?.sidIdent ?? null
              ),
            { timeout: 30_000 }
          )
          .toBe('BPK7F')
        await expect
          .poll(
            () =>
              host.window.evaluate(
                async () => (await window.winglog.getPlannedRoute())?.selection.sidIdent ?? null
              ),
            { timeout: 15_000 }
          )
          .toBe('BPK7F')
        // The host's Track page is open and shows no flight (its card, not Finish & save, which a planned flight keeps behind More); it is not left or reopened while the client starts one (F13).
        await host.window.getByRole('tab', { name: 'Track' }).click()
        await expect(host.window.getByRole('region', { name: 'Flight in progress' })).toHaveCount(0)
        await client.window.evaluate((id) => window.winglog.trackingStart(id), planned.id)
        await expect
          .poll(() => host.window.evaluate(async () => (await window.winglog.trackingGetActive()) !== null), {
            timeout: 30_000
          })
          .toBe(true)
        await expect(host.window.getByRole('region', { name: 'Flight in progress' })).toBeVisible({
          timeout: 15_000
        })
        // A Cancel on the client of a flight the sim PC has started is refused once and at once, with the reason (pre-release clean-up, step 3): not
        // asked four times with waits of 1, 2 and 4 seconds, which showed the message 3.5 to 7 seconds late and wrote four lines in the sim PC's log.
        const cancelStarted = Date.now()
        const cancelResult = await client.window.evaluate(async (id) => {
          try {
            await window.winglog.flightCancel(id)
            return 'cancelled'
          } catch (error) {
            return (error as Error).message
          }
        }, planned.id)
        expect(cancelResult).toContain('That flight has already started, or was cancelled, on the sim PC.')
        expect(Date.now() - cancelStarted).toBeLessThan(1500)
        const hostLog = readFileSync(mainLogPath(hostDir), 'utf8')
        expect(hostLog.split('[lan] lookup "flight.cancel" failed').length - 1).toBe(1)
        // The choice made for the planned flight is still the one the sim PC holds now that it flies it (it reached the sim PC by the lookup and by
        // sync; that the pick is sent there and taken for a planned flight is proved in client-ipc.test.ts and create-lan.test.ts), and a choice
        // made on the client while the sim PC flies is named to that flight and taken (edge 1).
        expect(
          await host.window.evaluate(
            async () => (await window.winglog.trackingGetProcedureSelection())?.sidIdent
          )
        ).toBe('BPK7F')
        await client.window.evaluate(() =>
          window.winglog.trackingSetProcedureSelection({
            departureRunway: null,
            sidIdent: 'LOGA2H',
            sidTransition: null,
            starIdent: null,
            starTransition: null,
            approachIdent: null,
            approachTransition: null,
            arrivalIcao: null
          })
        )
        await expect
          .poll(
            () =>
              host.window.evaluate(
                async () => (await window.winglog.trackingGetProcedureSelection())?.sidIdent ?? null
              ),
            { timeout: 15_000 }
          )
          .toBe('LOGA2H')
        await client.window.evaluate(() => window.winglog.trackingFinish())
        await expect
          .poll(() => host.window.evaluate(async () => (await window.winglog.trackingGetActive()) === null), {
            timeout: 30_000
          })
          .toBe(true)
        // A finish emits no track point, so only the data-changed message can take the flight off the host's page, with no tab change (F13).
        await expect(host.window.getByRole('region', { name: 'Flight in progress' })).toHaveCount(0, {
          timeout: 15_000
        })

        // The host starts tracking a flight; the client's own Track screen reads it as its own flight, found by uuid, with the host's
        // track so far, though the client tracks nothing and its flight ids are not the host's.
        // The client's Track page is open before the host starts, so it shows the flight with no tab change.
        await client.window.getByRole('tab', { name: 'Track' }).click()
        const hostFlight = await host.window.evaluate(async () => {
          const aircraft = (await window.winglog.aircraftList()).find((a) => a.registration === 'G-HOST')
          return window.winglog.trackingStartFree({
            aircraftId: aircraft?.id ?? null,
            simRegistration: null,
            simIcaoType: null,
            depIcao: 'EGLL',
            arrIcao: 'EGCC',
            flightNumber: 'TST1'
          })
        })
        expect(hostFlight).toBeTruthy()
        // Then the host cancels it and the client's page leaves it (F9).
        await expect(client.window.getByRole('region', { name: 'Flight in progress' })).toBeVisible({
          timeout: 30_000
        })
        await expect
          .poll(
            () =>
              client.window.evaluate(async () => {
                const active = await window.winglog.trackingGetActive()
                if (!active) return null
                const flight = (await window.winglog.flightList()).find((f) => f.id === active.flightId)
                return flight ? `${flight.depIcao}-${flight.arrIcao}` : 'unknown flight'
              }),
            { timeout: 30_000 }
          )
          .toBe('EGLL-EGCC')
        await expect
          .poll(
            () =>
              client.window.evaluate(async () => {
                const active = await window.winglog.trackingGetActive()
                return active ? (await window.winglog.trackPointList(active.flightId)).length : 0
              }),
            { timeout: 30_000 }
          )
          .toBeGreaterThan(0)
        expect(await client.window.evaluate(() => window.winglog.hostLinkGetStatus())).toMatchObject({
          state: 'connected',
          address: `127.0.0.1:${port}`
        })
        // The flight is still tracked on the host (the replay has not ended it), so the page leaves it because of the cancel and nothing else.
        expect(
          await host.window.evaluate(async () => (await window.winglog.trackingGetActive()) !== null)
        ).toBe(true)
        await host.window.evaluate(() => window.winglog.trackingStop())
        await expect(client.window.getByRole('region', { name: 'Flight in progress' })).toHaveCount(0, {
          timeout: 20_000
        })
        // A cancelled flight is dropped from the list; either way it did not complete by itself.
        const cancelled = await host.window.evaluate(
          async () => (await window.winglog.flightList()).find((f) => f.flightNumber === 'TST1')?.status
        )
        expect(['abandoned', undefined]).toContain(cancelled)
        // A free flight started from the client (step 1b of glass-map-pages): the sim PC, whose replayed sim is still connected, tracks
        // it in the sim's aircraft, and the flight reaches the client. The client's own sim is none, so the sim PC chooses nothing for it.
        await client.window.evaluate(() =>
          window.winglog.trackingStartFree({
            aircraftId: null,
            simRegistration: 'G-CLNT',
            simIcaoType: 'C172',
            depIcao: 'EGLL',
            arrIcao: 'EGCC',
            flightNumber: 'CLI1'
          })
        )
        await expect
          .poll(
            () =>
              host.window.evaluate(async () => {
                const active = await window.winglog.trackingGetActive()
                if (!active) return null
                const flight = (await window.winglog.flightList()).find((f) => f.id === active.flightId)
                return flight ? `${flight.flightNumber}:${flight.simRegistration}` : 'unknown flight'
              }),
            { timeout: 30_000 }
          )
          .toBe('CLI1:G-CLNT')
        await expect
          .poll(
            () =>
              client.window.evaluate(async () =>
                (await window.winglog.flightList()).some((f) => f.flightNumber === 'CLI1')
              ),
            { timeout: 30_000 }
          )
          .toBe(true)
        // A second press while that flight is tracked is refused, with the sim PC's reason, not started twice.
        await expect(
          client.window.evaluate(() =>
            window.winglog.trackingStartFree({
              aircraftId: null,
              simRegistration: 'G-CLNT',
              simIcaoType: 'C172',
              depIcao: 'EGLL',
              arrIcao: 'EGCC',
              flightNumber: 'CLI2'
            })
          )
        ).rejects.toThrow()
        await host.window.evaluate(() => window.winglog.trackingStop())
        // The host's replayed sim reaches the client's own hub, and so its screens: the client has no sim of its own.
        await expect
          .poll(
            () =>
              client.window.evaluate(async () => {
                const status = await window.winglog.getSimConnectionStatus()
                return status.state === 'connected' ? status.simConnectVersion : status.state
              }),
            { timeout: 15_000 }
          )
          .toBe('replay')
        // The host lists the client as a paired device.
        const devices = await host.window.evaluate(async () => (await window.winglog.lanGetStatus()).devices)
        expect(devices).toHaveLength(1)
        expect(devices[0]?.name).toContain('WingLog on')
        expect(devices[0]?.kind).toBe('twin')
        // The link is encrypted, and the host shows the pin of its certificate (never anything else of it).
        const lan = await host.window.evaluate(() => window.winglog.lanGetStatus())
        expect(lan.twinCertificate).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(JSON.stringify(lan)).not.toMatch(/PRIVATE KEY/)
        expect((await host.window.evaluate(() => window.winglog.lanGetStatus())).settings.enabled).toBe(false)
      } finally {
        await client.cleanup()
      }

      // A restart: the token and address are remembered, so it reconnects without a code.
      const again = await launchApp({ userDataDir: clientDir })
      try {
        await expect(again.window.getByText(/^Connected to the sim PC/)).toBeAttached({ timeout: 20_000 })
        // A Fly that cannot reach the sim PC leaves this computer as it was (pre-release clean-up, step 5): the sim PC is closed, the Fly is refused,
        // and no planned flight is left behind here.
        const plannedBefore = await again.window.evaluate(
          async () => (await window.winglog.flightList()).filter((f) => f.status === 'planned').length
        )
        await host.app.close()
        await expect
          .poll(() => again.window.evaluate(async () => (await window.winglog.hostLinkGetStatus()).state), {
            timeout: 30_000
          })
          .toBe('offline')
        const flyResult = await again.window.evaluate(async () => {
          const aircraft = (await window.winglog.aircraftList()).find((a) => a.registration === 'G-HOST')
          try {
            await window.winglog.flightCreate({
              aircraftId: aircraft?.id ?? 0,
              depIcao: 'EGLL',
              arrIcao: 'EGCC',
              flightNumber: 'MAC2'
            })
            return 'planned'
          } catch (error) {
            return (error as Error).message
          }
        })
        expect(flyResult).not.toBe('planned')
        expect(
          await again.window.evaluate(async () => {
            const flights = await window.winglog.flightList()
            return {
              planned: flights.filter((f) => f.status === 'planned').length,
              left: flights.some((f) => f.flightNumber === 'MAC2')
            }
          })
        ).toEqual({ planned: plannedBefore, left: false })
        await again.window.evaluate(() => window.winglog.hostLinkForget())
        await expect(again.window.getByText('No sim PC paired')).toBeAttached()
      } finally {
        await again.cleanup()
      }
    } finally {
      await host.cleanup()
    }
  } finally {
    await gsx.stop()
    rmSync(clientDir, { recursive: true, force: true })
    rmSync(hostDir, { recursive: true, force: true })
  }
})

/** Adds an aircraft on the Fleet page, as the pilot does: registration and type. */
async function addAircraft(page: Page, registration: string, icaoType = 'A320'): Promise<void> {
  await page.getByRole('tab', { name: 'Fleet' }).click()
  await page.getByRole('button', { name: 'New aircraft' }).click()
  await page.getByRole('textbox').first().fill(registration)
  await page.getByPlaceholder('e.g. A350, Boeing, B77W, or type an ICAO code').fill(icaoType)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(registration).first()).toBeVisible()
}

const fleetOf = (page: Page): Promise<string[]> =>
  page.evaluate(async () => (await window.winglog.aircraftList()).map((a) => a.registration).sort())

// winglog-backend's docs/plans/v2-merge.md R8: a second computer adds aircraft before and after it has paired, and they reach the sim PC.
// The same registration added on both is one aircraft.
test('aircraft added on the second computer, before and after pairing, reach the sim PC', async () => {
  test.setTimeout(120_000)
  const clientDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-client-'))
  const port = await freePort()
  try {
    const setup = await launchApp({ userDataDir: clientDir })
    try {
      const capabilities = await setup.window.evaluate(() => window.winglog.appGetCapabilities())
      skipWithoutMultiDevice(capabilities.multiDevice)
      await setup.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
    } finally {
      await setup.cleanup()
    }

    const host = await launchApp({ env: { WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' } })
    try {
      await addAircraft(host.window, 'G-BOTH')
      const code = await host.window.evaluate(async (lanPort) => {
        await window.winglog.lanSetSettings({ twinEnabled: true, port: lanPort })
        return (await window.winglog.lanStartPairing('twin')).twinPairing?.code ?? ''
      }, port)
      const client = await launchApp({ userDataDir: clientDir })
      try {
        await addAircraft(client.window, 'G-BOTH', 'A321')
        await addAircraft(client.window, 'G-MACA')
        await client.window.evaluate(([a, c]) => window.winglog.hostLinkPair(a, c), [
          `127.0.0.1:${port}`,
          code
        ] as const)
        await expect.poll(() => fleetOf(host.window), { timeout: 30_000 }).toEqual(['G-BOTH', 'G-MACA'])
        await expect.poll(() => fleetOf(client.window), { timeout: 30_000 }).toEqual(['G-BOTH', 'G-MACA'])

        // Where both said something, the sim PC's stands: the second computer's copy only fills gaps.
        for (const page of [host.window, client.window]) {
          const type = () =>
            page.evaluate(
              async () =>
                (await window.winglog.aircraftList()).find((a) => a.registration === 'G-BOTH')?.icaoType
            )
          await expect.poll(type).toBe('A320')
        }

        await addAircraft(client.window, 'G-LATE')
        await expect
          .poll(() => fleetOf(host.window), { timeout: 30_000 })
          .toEqual(['G-BOTH', 'G-LATE', 'G-MACA'])
      } finally {
        await client.cleanup()
      }
    } finally {
      await host.cleanup()
    }
  } finally {
    rmSync(clientDir, { recursive: true, force: true })
  }
})
