import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test, type Page } from '@playwright/test'
import { freePort } from './lan-device'
import { launchMultiDeviceApp as launchApp, skipWithoutMultiDevice } from './multi-device-build'

// A landing's score is worked out on the sim PC and kept on the landing (winglog-backend's docs/plans/landing-score-on-row.md), so a paired
// computer shows the same one. The runway here is the sim's own, which only the sim PC has: a computer working the score out for itself
// would have only the airport database's runway.

/** Narrower than the airport database's WSSS 20R, so the two runways can be told apart. */
const SIM_WIDTH_M = 45

/**
 * A completed flight with a landing on the sim's runway, written with the app closed: the sim PC scores it at its next launch.
 *
 * @param profile The sim PC's profile folder.
 * @param flightId A planned flight in it.
 */
function seedSimRunwayLanding(profile: string, flightId: number): void {
  const db = new DatabaseSync(join(profile, 'winglog.db'))
  const at = new Date().toISOString()
  try {
    db.prepare(
      `UPDATE flight SET status = 'completed', actual_out_utc = ?, actual_off_utc = ?, actual_on_utc = ?, actual_in_utc = ?, updated_at = ?
       WHERE id = ?`
    ).run(at, at, at, at, at, flightId)
    db.prepare(
      `INSERT INTO navdata_runway (icao, ident, heading_true_deg, length_m, width_m, surface, threshold_lat, threshold_lon, source, fetched_at)
       VALUES ('WSSS', '20R', 203, 3221, ?, 4, 1.3757, 103.9887, 'sim-facility', ?)`
    ).run(SIM_WIDTH_M, at)
    db.prepare(
      `INSERT INTO landing (flight_id, seq, icao, touchdown_ts_utc, vertical_speed_ms, g_force, pitch_deg, bank_deg, heading_true_deg,
         indicated_airspeed_ms, ground_speed_ms, wind_speed_ms, wind_direction_deg, headwind_ms, crosswind_ms, crab_deg, runway_ident,
         distance_from_threshold_m, centreline_offset_m, touchdown_source, runway_source, uuid, updated_at)
       VALUES (?, 1, 'WSSS', ?, -1.8, 1.3, -4, 0, 203, 70, 68, 5, 200, 4, 1, 1, '20R', 420, 9, 'derived', 'sim', ?, ?)`
    ).run(flightId, at, crypto.randomUUID(), at)
  } finally {
    db.close()
  }
}

/** The one flight's final landing as this computer holds it. */
function keptLanding(page: Page): Promise<{ score: number | null; widthM: number | null }> {
  return page.evaluate(async () => {
    const [flight] = await window.winglog.logbookListCompletedFlights()
    const landing = flight ? (await window.winglog.logbookListLandings(flight.id)).at(-1) : undefined
    return { score: landing?.score?.score ?? null, widthM: landing?.runway?.widthM ?? null }
  })
}

test('a paired computer shows the landing score the sim PC worked out, on the sim’s own runway', async () => {
  test.setTimeout(120_000)
  const clientDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-client-'))
  const hostDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-host-'))
  const port = await freePort()
  const env = { WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' }
  try {
    const setup = await launchApp({ userDataDir: clientDir })
    try {
      const capabilities = await setup.window.evaluate(() => window.winglog.appGetCapabilities())
      skipWithoutMultiDevice(capabilities.multiDevice)
      await setup.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
    } finally {
      await setup.cleanup()
    }

    const first = await launchApp({ userDataDir: hostDir, env })
    let flightId: number
    try {
      flightId = await first.window.evaluate(async () => {
        const api = window.winglog
        const { id: aircraftId } = await api.aircraftCreate({ registration: 'G-SCOR', icaoType: 'A320' })
        return (await api.flightCreate({ aircraftId, depIcao: 'EGLL', arrIcao: 'WSSS' })).id
      })
    } finally {
      await first.cleanup()
    }
    seedSimRunwayLanding(hostDir, flightId)

    const host = await launchApp({ userDataDir: hostDir, env })
    try {
      const scored = await keptLanding(host.window)
      expect(scored.score).not.toBeNull()
      expect(scored.widthM).toBe(SIM_WIDTH_M)

      const code = await host.window.evaluate(async (lanPort) => {
        await window.winglog.lanSetSettings({ twinEnabled: true, port: lanPort })
        return (await window.winglog.lanStartPairing('twin')).twinPairing?.code ?? ''
      }, port)
      const client = await launchApp({ userDataDir: clientDir })
      try {
        await client.window.evaluate(([address, pairing]) => window.winglog.hostLinkPair(address, pairing), [
          `127.0.0.1:${port}`,
          code
        ] as const)
        await expect.poll(() => keptLanding(client.window), { timeout: 30_000 }).toEqual(scored)

        await client.window.getByRole('tab', { name: 'Logbook' }).click()
        await client.window.getByRole('row', { name: /EGLL.*WSSS/ }).click()
        const card = client.window.getByRole('region', { name: 'Landing', exact: true })
        await expect(card.getByText(String(scored.score), { exact: true })).toBeVisible()
        await expect(card.getByText('of 100')).toBeVisible()
      } finally {
        await client.cleanup()
      }
    } finally {
      await host.cleanup()
    }
  } finally {
    rmSync(clientDir, { recursive: true, force: true })
    rmSync(hostDir, { recursive: true, force: true })
  }
})
