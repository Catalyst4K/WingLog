import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { freePort, openPhone } from './lan-device'
import { FakeGsxRemoteServer } from './gsx-remote-server'
import { ScriptedGsx } from './gsx-routine-session'
import { launchMultiDeviceApp as launchApp, skipWithoutMultiDevice } from './multi-device-build'

// Findings F2, F5 and F6 of winglog-backend's docs/plans/multi-device.md: a page that is open on the client must follow the host's live data
// without the pilot leaving the page and coming back. Two real apps on loopback, as in multi-device-link.spec.ts (needs the multi-device
// build: `npm run test:e2e:multi`).
test('a GSX routine started on the client shows as running on the client page without a page change', async () => {
  const clientDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-client-'))
  const fixture = join(process.cwd(), 'src/main/tracking/__fixtures__/short-hop-egll-egcc.ndjson')
  const port = await freePort()
  const server = await FakeGsxRemoteServer.start()
  const gsx = new ScriptedGsx(server)
  try {
    const setup = await launchApp({ userDataDir: clientDir })
    try {
      const capabilities = await setup.window.evaluate(() => window.winglog.appGetCapabilities())
      skipWithoutMultiDevice(capabilities.multiDevice)
      await setup.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
    } finally {
      await setup.cleanup()
    }
    const host = await launchApp({
      env: {
        WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1',
        WINGLOG_E2E_BEYONDATC_PORT: String(await freePort()),
        WINGLOG_E2E_FIXTURE: fixture,
        WINGLOG_E2E_REPLAY_MODE: 'paced',
        WINGLOG_E2E_REPLAY_SPEED: '200'
      }
    })
    try {
      const code = await host.window.evaluate(async (lanPort) => {
        const api = window.winglog
        await api.lanSetSettings({ twinEnabled: true, port: lanPort })
        return (await api.lanStartPairing('twin')).twinPairing?.code ?? ''
      }, port)
      await host.window.evaluate(
        (gsxPort) => window.winglog.settingsSetGsxRemote({ enabled: true, host: '127.0.0.1', port: gsxPort }),
        server.port
      )
      await server.waitForConnection()
      gsx.sendBootSnapshot()

      const client = await launchApp({ userDataDir: clientDir })
      try {
        await client.window.evaluate(([address, pairing]) => window.winglog.hostLinkPair(address, pairing), [
          `127.0.0.1:${port}`,
          code
        ] as const)
        await expect(client.window.getByText(/^Connected to the sim PC/)).toBeAttached({ timeout: 15_000 })
        await client.window.getByRole('tab', { name: 'Ground services' }).click()
        await expect(client.window.getByRole('button', { name: 'Departure', exact: true })).toBeEnabled({
          timeout: 15_000
        })

        // F5: press a routine on the client page and stay on it.
        await client.window.getByRole('button', { name: 'Departure', exact: true }).click()
        await expect(client.window.getByTestId('gsx-routine-progress').getByText('Stage 1 of 2')).toBeVisible(
          {
            timeout: 10_000
          }
        )
      } finally {
        await client.cleanup()
      }
    } finally {
      await host.cleanup()
    }
  } finally {
    await server.stop()
    rmSync(clientDir, { recursive: true, force: true })
  }
})

test('a scheduled flight shows its airline on the twin and phone and leaves the twin Schedule after save', async () => {
  test.setTimeout(90_000)
  const clientDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-schedule-twin-'))
  const port = await freePort()
  const fixture = join(process.cwd(), 'src/main/tracking/__fixtures__/short-hop-egll-egcc.ndjson')
  try {
    const setup = await launchApp({ userDataDir: clientDir })
    try {
      skipWithoutMultiDevice(
        (await setup.window.evaluate(() => window.winglog.appGetCapabilities())).multiDevice
      )
      await setup.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
    } finally {
      await setup.cleanup()
    }
    const host = await launchApp({
      env: {
        WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1',
        WINGLOG_E2E_FIXTURE: fixture,
        WINGLOG_E2E_REPLAY_SPEED: '200',
        WINGLOG_E2E_REPLAY_HOLD: '1'
      }
    })
    try {
      const seed = await host.window.evaluate(async (lanPort) => {
        const api = window.winglog
        // This test starts the flight itself; under load the automatic start could get there first.
        await api.settingsSetTracking({ autoStart: false, autoFinish: true })
        await api.lanSetSettings({ enabled: true, twinEnabled: true, port: lanPort })
        const phone = (await api.lanStartPairing()).pairing?.code ?? ''
        const twin = (await api.lanStartPairing('twin')).twinPairing?.code ?? ''
        const airline = await api.fleetAirlineSave({ name: 'Replay Atlantic', iata: 'R7', colour: '#31568a' })
        const aircraft = await api.aircraftCreate({
          registration: 'G-TWIN',
          icaoType: 'A320',
          airlineId: airline.id
        })
        const schedule = await api.scheduleSave({
          aircraftId: aircraft.id,
          depIcao: 'EGLL',
          arrIcao: 'EGCC',
          scheduledOutUtc: '2031-04-05T07:30:00.000Z',
          flightNumber: '72'
        })
        const flight = await api.flightCreate({
          aircraftId: aircraft.id,
          depIcao: 'EGLL',
          arrIcao: 'EGCC',
          flightNumber: 'RPL72',
          scheduledFlightUuid: schedule.uuid
        })
        return { phone, twin, flightId: flight.id }
      }, port)
      const client = await launchApp({ userDataDir: clientDir })
      try {
        await client.window.evaluate(
          ([hostPort, code]) => window.winglog.hostLinkPair(`127.0.0.1:${hostPort}`, code),
          [port, seed.twin] as const
        )
        await expect(client.window.getByText(/^Connected to the sim PC/)).toBeAttached()
        await client.window.getByRole('tab', { name: 'Schedule' }).click()
        await client.window.getByRole('button', { name: /Replay Atlantic/ }).click()
        await expect(client.window.getByText('In Dispatch', { exact: false })).toBeVisible()
        const phone = await openPhone(host.app, `http://127.0.0.1:${port}/#code=${seed.phone}`)
        try {
          await expect(phone.getByRole('img', { name: 'Replay Atlantic' })).toBeVisible()
          await host.window.evaluate((id) => window.winglog.trackingStart(id), seed.flightId)
          await expect(client.window.getByRole('button', { name: 'Open Track' })).toBeVisible()
          await expect
            .poll(
              () =>
                host.window.evaluate(async (id) => {
                  const saved = (await window.winglog.flightList()).find((flight) => flight.id === id)
                  return !!saved?.actualOnUtc || saved?.status === 'completed'
                }, seed.flightId),
              { timeout: 30_000 }
            )
            .toBe(true)
          await host.window.evaluate(async () => {
            if (await window.winglog.trackingGetActive()) await window.winglog.trackingFinish()
          })
          await expect(client.window.getByRole('button', { name: 'Open Track' })).toHaveCount(0)
          await expect(
            client.window.getByText('Nothing scheduled for Replay Atlantic. Add a flight to plan ahead.')
          ).toBeVisible()
          await client.window.getByRole('tab', { name: 'Logbook' }).click()
          await client.window.getByRole('button', { name: /Replay Atlantic/ }).click()
          await expect(client.window.getByRole('row', { name: /RPL72/ })).toBeVisible()
        } finally {
          await phone.close()
        }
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

test('a client says the sim PC can’t be reached once it closes, not that its add-ons are off', async () => {
  test.setTimeout(90_000)
  const clientDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-away-'))
  const port = await freePort()
  try {
    const setup = await launchApp({ userDataDir: clientDir })
    try {
      skipWithoutMultiDevice(
        (await setup.window.evaluate(() => window.winglog.appGetCapabilities())).multiDevice
      )
      await setup.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
    } finally {
      await setup.cleanup()
    }
    const host = await launchApp({ env: { WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' } })
    let hostOpen = true
    try {
      const code = await host.window.evaluate(async (lanPort) => {
        const api = window.winglog
        await api.lanSetSettings({ twinEnabled: true, port: lanPort })
        await api.settingsSetGsxRemote({ enabled: true, host: '127.0.0.1', port: 8744 })
        await api.settingsSetBeyondAtc({ enabled: true, host: '127.0.0.1' })
        return (await api.lanStartPairing('twin')).twinPairing?.code ?? ''
      }, port)
      const client = await launchApp({ userDataDir: clientDir })
      try {
        const page = client.window
        await page.evaluate(([address, pairing]) => window.winglog.hostLinkPair(address, pairing), [
          `127.0.0.1:${port}`,
          code
        ] as const)
        await expect(page.getByText(/^Connected to the sim PC/)).toBeAttached({ timeout: 15_000 })
        await expect(page.getByRole('tab', { name: 'Ground services' })).toBeVisible()
        // Open while the sim PC is still there: the page has to notice the link dropping.
        await page.getByRole('tab', { name: 'Ground services' }).click()
        await host.cleanup()
        hostOpen = false
        await expect(page.getByText(/Can’t reach the sim PC/)).toBeVisible({ timeout: 30_000 })
        for (const tab of ['Ground services', 'BeyondATC']) {
          await page.getByRole('tab', { name: tab }).click()
          await expect(page.getByText(/Can’t reach the sim PC/)).toBeVisible({ timeout: 30_000 })
          await expect(page.getByText(/is off/)).toHaveCount(0)
        }
      } finally {
        await client.cleanup()
      }
    } finally {
      if (hostOpen) await host.cleanup()
    }
  } finally {
    rmSync(clientDir, { recursive: true, force: true })
  }
})
