import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { launchApp } from './launch-app'
import { FakeBeyondAtcServer, LARGE_REAL_SNAPSHOT } from './beyondatc-server'
import { FakeGsxRemoteServer, VHHH_BOOT_SNAPSHOT } from './gsx-remote-server'
import { electronBinary } from './electron-binary'

/**
 * Generates the manual's screenshots into docs/manual/images (winglog-backend's
 * docs/plans/user-docs-v1-4.md, "Images"): the real built app, on a demo profile seeded from
 * the committed replay fixtures and fake add-on servers, never anyone's real data. Light theme,
 * English, a fixed window size, so a re-run after a UI change gives matching images.
 *
 * Run with `npm run manual:screenshots` (builds first). Not part of the e2e suite: it writes
 * files and needs BeyondATC's real port free (close BeyondATC first).
 */
// For a look at the whole UI rather than the manual: WINGLOG_SHOTS_OUT picks the folder and WINGLOG_SHOTS_THEME (light or dark) the theme.
const OUT = process.env.WINGLOG_SHOTS_OUT ?? join(process.cwd(), 'docs', 'manual', 'images')
const THEME: 'light' | 'dark' = process.env.WINGLOG_SHOTS_THEME === 'dark' ? 'dark' : 'light'
// The page's size, set on the page itself: a window's borders differ between Windows and macOS, and a small
// screen holds the window smaller than this.
const WIDTH = 1424
const HEIGHT = 861

async function prepare(page: Page): Promise<void> {
  await page.setViewportSize({ width: WIDTH, height: HEIGHT })
  // Light theme for print (or dark, for a look at it). App reads the theme at start, so reload to apply it.
  await page.evaluate((theme) => (globalThis as unknown as Window).winglog.settingsSetTheme(theme), THEME)
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
}

async function shot(page: Page, name: string): Promise<void> {
  // Let maps and charts settle before capturing.
  await page.waitForTimeout(1500)
  // One pixel for each CSS pixel, so a Retina screen gives the same size of picture as the PC.
  await page.screenshot({ path: join(OUT, `${name}.png`), scale: 'css' })
}

/**
 * A fresh profile with the committed replay flights in its logbook.
 *
 * @param globeRoutes Whether to add a few long imported routes, so Home's globe and Stats have more to show.
 * @returns The profile's folder.
 */
function seededProfile(globeRoutes = false): string {
  const dir = mkdtempSync(join(tmpdir(), 'winglog-manual-shots-'))
  const electronBin = electronBinary()
  execFileSync(
    electronBin,
    [
      './node_modules/vitest/vitest.mjs',
      'run',
      '--config',
      'config/vitest.config.ts',
      'src/main/tracking/seed-e2e-completed-flight.test.ts'
    ],
    {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        WINGLOG_E2E_SEED_DB_PATH: join(dir, 'winglog.db'),
        WINGLOG_E2E_GLOBE_ROUTES: globeRoutes ? '1' : '0'
      },
      stdio: 'inherit'
    }
  )
  return dir
}

/**
 * One consistent clearance exchange for the BeyondATC page, on the same flight as
 * LARGE_REAL_SNAPSHOT (Singapore 830 Super, WSSS -> ZSPD, ATIS B: departures 20C). The wording
 * follows real BeyondATC lines from Player.log (ZSPD); ANIT8B is a real WSSS SID
 * off 20C in the sim's navdata.
 */
const DEMO_CLEARANCE = [
  'CommsState: {"mode": "awaiting", "text": "Awaiting Response"}',
  'Player: Singapore Delivery, Singapore 830 Super, Airbus A380-800, request IFR clearance to Pudong airport, Information B.',
  'CommsState: {"mode": "speaking", "text": "Speaking"}',
  'ATC: Singapore 830 Super, Singapore Delivery, information B correct, cleared to Pudong via ANIT8B departure, runway 20C, climb via SID to 5,000, squawk 2341.',
  'Player: Cleared to Pudong via ANIT8B departure, runway 20C, climb via SID to 5,000, squawk 2341, Singapore 830 Super.',
  'ATC: Singapore 830 Super, readback correct. Contact ground 124.3 when ready for pushback or engine start.',
  'CommsState: {"mode": "ready", "text": ""}'
]

/** A transparent 1×1 GIF. */
const BLANK_ICON = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

test.beforeAll(() => mkdirSync(OUT, { recursive: true }))

test('first-launch setup', async () => {
  const { window: page, cleanup } = await launchApp({ keepSetup: true })
  try {
    await prepare(page)
    await expect(page.getByRole('dialog', { name: 'Welcome to WingLog' })).toBeVisible()
    await shot(page, 'setup-welcome')
    await page.getByRole('button', { name: 'Get started' }).click()
    // Which computer this is, SimBrief, then language and units.
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByRole('dialog', { name: 'Add-ons' })).toBeVisible()
    await shot(page, 'setup-addons')
  } finally {
    await cleanup()
  }
})

test('fleet, logbook and settings on a seeded profile', async () => {
  const userDataDir = seededProfile()
  const { window: page, cleanup } = await launchApp({ userDataDir })
  try {
    await prepare(page)
    // A small demo fleet alongside the seeded G-TEST.
    await page.evaluate(async () => {
      const api = (globalThis as unknown as Window).winglog
      await api.aircraftCreate({
        registration: 'G-WLAA',
        icaoType: 'A20N',
        operator: 'Demo Air',
        currentIcao: 'EGLL'
      })
      await api.aircraftCreate({
        registration: 'G-WLAB',
        icaoType: 'B38M',
        operator: 'Demo Air',
        currentIcao: 'EGCC'
      })
      await api.aircraftCreate({
        registration: 'G-WLHV',
        icaoType: 'A359',
        operator: 'Demo Air',
        currentIcao: 'VHHH'
      })
    })
    // Fleet reads its list when it opens: leave and come back to pick up the new aircraft.
    await page.getByRole('tab', { name: 'Logbook' }).click()
    await page.getByRole('tab', { name: 'Fleet' }).click()
    await expect(page.getByText('G-WLHV')).toBeVisible()
    await shot(page, 'fleet')
    await page.getByText('G-TEST').click()
    await expect(page.getByRole('heading', { name: /G-TEST/ })).toBeVisible()
    await shot(page, 'fleet-aircraft')
    await page.getByRole('button', { name: /Back to fleet/ }).click()

    await page.getByRole('tab', { name: 'Logbook' }).click()
    const row = page.getByRole('row', { name: /EGLL.*EGCC/ })
    await expect(row).toBeVisible()
    await shot(page, 'logbook-list')
    await row.click()
    await expect(page.getByText('Touchdown rate')).toBeVisible()
    await shot(page, 'logbook-detail')

    await page.getByRole('tab', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: 'Units' })).toBeVisible()
    await shot(page, 'settings-ui')
    for (const [tab, name] of [
      ['GSX', 'settings-gsx'],
      ['Online network', 'settings-online'],
      ['Devices', 'settings-devices']
    ] as const) {
      await page.getByRole('tab', { name: tab, exact: true }).click()
      await shot(page, name)
    }
    await page.getByRole('tab', { name: 'About' }).click()
    await expect(page.getByRole('button', { name: 'Manual (PDF)' })).toBeVisible()
    await shot(page, 'settings-about')
  } finally {
    await cleanup()
    rmSync(userDataDir, { recursive: true, force: true })
  }
})

test('Home and the Logbook statistics', async () => {
  const userDataDir = seededProfile(true)
  const { window: page, cleanup } = await launchApp({ userDataDir })
  try {
    await prepare(page)
    // Without the seed's circuits flight, which ends in a crash: not the landing to open the manual on.
    await page.evaluate(async () => {
      const api = (globalThis as unknown as Window).winglog
      for (const flight of await api.flightList()) {
        if (flight.depIcao === 'VHHH') await api.flightDelete(flight.id)
      }
    })
    await page.reload()
    await expect(page.getByRole('img', { name: /routes? on the globe/ })).toBeVisible()
    // The globe draws its land after the page is up.
    await page.waitForTimeout(3000)
    await shot(page, 'home')
    await page.getByRole('button', { name: /flights/ }).click()
    await expect(page.getByRole('heading', { name: 'Records' })).toBeVisible()
    await shot(page, 'logbook-stats')
  } finally {
    await cleanup()
    rmSync(userDataDir, { recursive: true, force: true })
  }
})

/** A plan and a weather report for the Dispatch screen, the way SimBrief and aviationweather.gov would give them (Hong Kong to Heathrow). */
const DEMO_OFP = {
  ofpId: 'demo-ofp',
  airac: null,
  aircraftIcaoType: 'A35K',
  aircraftRegistration: 'G-WLHV',
  flightNumber: 'BAW32',
  depIcao: 'VHHH',
  arrIcao: 'EGLL',
  altnIcao: 'EGCC',
  routeString:
    'A461 SHL W22 TEPID W24 OSNOV G586 GMC B330 ELKAL W179 OMBON W195 IDOPA W197 ANDIM B215 IBANO G470 AKLAS W192 FKG A368 SARIN N161 LEYLA T916 MATAL DCT TABAS DCT REBLO UM11 CRM UL746 ODERO',
  cruiseAltM: 10424,
  schedOutUtc: '2026-09-14T21:25:00.000Z',
  schedInUtc: '2026-09-15T09:30:00.000Z',
  fuelPlannedKg: 97800,
  pax: 307,
  cargoKg: 7675,
  zfwKg: 186928,
  towKg: 284229,
  ldwKg: 196907,
  costIndex: 200,
  waypoints: [],
  stepClimbs: [
    { atIdent: 'VHHH', toAltitudeFt: 34100, native: { unit: 'm', value: 10400 } },
    { atIdent: 'IGNAK', toAltitudeFt: 33136, native: { unit: 'm', value: 10100 } },
    { atIdent: 'SARIN', toAltitudeFt: 36000, native: { unit: 'ft', value: 36000 } },
    { atIdent: 'DEXIT', toAltitudeFt: 40000, native: { unit: 'ft', value: 40000 } }
  ],
  ofpJson: '{}',
  matchedAircraftId: null,
  simbriefIsCustom: false,
  simbriefInternalId: null
}

test('the Dispatch page with a fetched plan', async () => {
  const userDataDir = seededProfile()
  const { app, window: page, cleanup } = await launchApp({ userDataDir })
  try {
    await prepare(page)
    await page.evaluate(() =>
      (globalThis as unknown as Window).winglog.aircraftCreate({
        registration: 'G-WLHV',
        icaoType: 'A35K',
        operator: 'British Airways',
        currentIcao: 'VHHH'
      })
    )
    // The two outside services answered by the main process with canned data.
    await app.evaluate(({ ipcMain }, ofp) => {
      ipcMain.removeHandler('dispatch:fetch-ofp')
      ipcMain.handle('dispatch:fetch-ofp', () => ofp)
      ipcMain.removeHandler('weather:get-metars')
      ipcMain.handle('weather:get-metars', () => [
        {
          icao: 'VHHH',
          rawText:
            'METAR VHHH 142030Z VRB02KT 9999 FEW010 SCT030 27/24 Q1012 TEMPO 3000 TSRA SHRA FEW010CB SCT015',
          observedUtc: new Date(Date.now() - 22 * 60_000).toISOString(),
          flightCategory: 'VFR'
        }
      ])
    }, DEMO_OFP)
    await page.reload()
    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await page.getByRole('button', { name: 'Fetch latest OFP' }).click()
    await expect(page.getByRole('heading', { name: 'BAW32 · VHHH → EGLL' })).toBeVisible()
    await expect(page.getByText('METAR VHHH')).toBeVisible()
    await shot(page, 'dispatch')
  } finally {
    await cleanup()
    rmSync(userDataDir, { recursive: true, force: true })
  }
})

test('a live free flight on Track', async () => {
  const fixturePath = join(process.cwd(), 'src/main/tracking/__fixtures__/short-hop-egll-egcc.ndjson')
  const { window: page, cleanup } = await launchApp({
    env: {
      WINGLOG_E2E_FIXTURE: fixturePath,
      WINGLOG_E2E_REPLAY_MODE: 'paced',
      WINGLOG_E2E_REPLAY_SPEED: '40'
    }
  })
  try {
    await prepare(page)
    await page.getByRole('tab', { name: 'Track' }).click()
    await page.getByRole('button', { name: 'Free flight' }).click()
    await page.getByRole('button', { name: 'Start tracking' }).click()
    // Into the climb, so the map shows a trail behind the aircraft.
    await expect(page.locator('[data-testid="phase-lights"] [aria-current="step"]')).toHaveText(/climb/i, {
      timeout: 240_000
    })
    await page.waitForTimeout(10_000)
    await shot(page, 'track')
  } finally {
    await cleanup()
  }
})

test('the BeyondATC page', async () => {
  const server = await FakeBeyondAtcServer.start()
  const { window: page, cleanup } = await launchApp({ env: server.env })
  try {
    await prepare(page)
    await page.evaluate(() =>
      (globalThis as unknown as Window).winglog.settingsSetBeyondAtc({ enabled: true, host: '127.0.0.1' })
    )
    await server.waitForConnection()
    server.sendLines(...LARGE_REAL_SNAPSHOT)
    server.sendLines(...DEMO_CLEARANCE)
    await page.reload()
    await page.getByRole('tab', { name: 'BeyondATC' }).click()
    await expect(page.getByText('Latest instruction')).toBeVisible()
    await shot(page, 'beyondatc')
  } finally {
    await cleanup()
    await server.stop()
  }
})

test('the Ground services page', async () => {
  const server = await FakeGsxRemoteServer.start()
  const { window: page, cleanup } = await launchApp()
  try {
    await prepare(page)
    await page.evaluate(
      (port) =>
        (globalThis as unknown as Window).winglog.settingsSetGsxRemote({
          enabled: true,
          host: '127.0.0.1',
          port
        }),
      server.port
    )
    await server.waitForConnection()
    // The fake's command icons aren't real pictures, and WingLog ships none of GSX's: show blanks, not broken ones.
    const commandIcons = Object.fromEntries(
      Object.keys(VHHH_BOOT_SNAPSHOT.commandIcons).map((key) => [key, BLANK_ICON])
    )
    server.sendSnapshot({ ...VHHH_BOOT_SNAPSHOT, commandIcons })
    await page.reload()
    await page.getByRole('tab', { name: 'Ground services' }).click()
    await expect(page.getByText('GSX Menu')).toBeVisible()
    await shot(page, 'gsx')
  } finally {
    await cleanup()
    await server.stop()
  }
})
