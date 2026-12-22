import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { launchApp } from './launch-app'
import { electronBinary } from './electron-binary'

/**
 * Logbook's browse/detail/delete flow against the real built app, per winglog-backend's
 * docs/plans/test-coverage.md Phase 4. Logbook only ever shows *completed* flights, and
 * there's no way to reach that state through the UI alone without either a live sim or a
 * network-dependent SimBrief OFP (Dispatch's "Fetch"/"Generate" both hit a real external
 * service — not something a headless CI run can rely on). So this seeds one real completed
 * flight first, via src/main/tracking/seed-e2e-completed-flight.test.ts — which runs the
 * same committed replay fixture flight-replay.test.ts already replays through the real
 * TrackingController/FlightRecorder/landing-capture pipeline, just written to a real db
 * file instead of `:memory:` — then launches the app pointed at that pre-seeded profile
 * instead of an empty one.
 */
let userDataDir: string

test.beforeAll(() => {
  userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-logbook-'))
  const dbPath = join(userDataDir, 'winglog.db')
  // Same electron-as-node recipe as package.json's db:migrate/test scripts (better-sqlite3
  // is built for Electron's Node ABI) — the real binary directly (not the node_modules/.bin
  // shim), since that's a .cmd on Windows and execFileSync can't run one without a shell.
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
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', WINGLOG_E2E_SEED_DB_PATH: dbPath },
      stdio: 'inherit'
    }
  )
})

test.afterAll(() => {
  rmSync(userDataDir, { recursive: true, force: true })
})

test('a narrow window’s list rows say what their figures are, since they have no column headings (v2-design G2)', async () => {
  const { app, window, cleanup } = await launchApp({ userDataDir })
  try {
    // 760 px of page is the wrap width (v2-design.md, "Wrapping"); a 700 px window is well inside it.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(700, 900))
    await window.getByRole('tab', { name: 'Logbook' }).click()
    const flight = window.getByRole('row', { name: /EGLL.*EGCC/ })
    // \s: the word and its figure are joined by a no-break space.
    await expect(flight.getByText(/\sblock$/)).toBeVisible()
    await window.getByRole('tab', { name: 'Fleet' }).click()
    const aircraft = window.getByRole('row', { name: /G-TEST/ })
    await expect(aircraft.getByText(/\sflights?$/)).toBeVisible()
    await expect(aircraft.getByText(/\sh$/)).toBeVisible()

    await window.getByRole('tab', { name: 'Logbook' }).click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1100, 900))
    await expect(window.getByRole('columnheader', { name: 'Fuel burn' })).toBeHidden()
    await expect(window.getByRole('columnheader', { name: 'Route' })).toBeVisible()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 900))
    await expect(window.getByRole('columnheader', { name: 'Fuel burn' })).toBeVisible()
    await window.getByRole('tab', { name: 'Fleet' }).click()

    // Wide again: the headings say what the figures are, so the words go and the bare figures show under them.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 900))
    await expect(window.getByRole('columnheader', { name: 'Flights' })).toBeVisible()
    await expect(aircraft.getByText(/\sflights?$/)).toBeHidden()
    await expect(aircraft.getByText(/\sh$/)).toBeHidden()
    await expect(aircraft.locator('[data-layout="wide"]').last()).toBeVisible()
  } finally {
    await cleanup()
  }
})

// The glass lists (docs glass-lists.md, steps 2 and 3; board 22): resting on a row turns the globe behind the list to it and marks the
// row; the row still opens its page. The globe's canvas carries its view as drawn (`data-view`): a turn passes through many views on
// its way, and with reduced motion the globe cuts straight to the new one (and crossfades).

/** Starts recording each view the globe draws. */
async function watchViews(window: Page): Promise<void> {
  await window.getByTestId('route-globe').evaluate((canvas) => {
    const seen = [canvas.getAttribute('data-view')]
    ;(window as unknown as { views: (string | null)[] }).views = seen
    new MutationObserver(() => seen.push(canvas.getAttribute('data-view'))).observe(canvas, {
      attributes: true,
      attributeFilter: ['data-view']
    })
  })
}

/** The distinct views drawn since `watchViews`, once the globe has settled. */
async function viewsDrawn(window: Page): Promise<string[]> {
  await window.waitForTimeout(800) // the 150 ms rest and the 450 ms turn, with room to spare
  const views = await window.evaluate(() => (window as unknown as { views: (string | null)[] }).views)
  return [...new Set(views)].filter((v): v is string => v !== null)
}

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`resting on a Fleet row and a Logbook row turns the globe to it, and the row still opens (motion: ${motion})`, async () => {
    const { window, cleanup } = await launchApp({ userDataDir })
    try {
      await window.emulateMedia({ reducedMotion: motion })
      const expectMoved = async (): Promise<void> => {
        const views = await viewsDrawn(window)
        if (motion === 'reduce')
          expect(views).toHaveLength(2) // the view before and the new one: a cut, no turn
        else expect(views.length).toBeGreaterThan(2) // the turn's frames between them
      }

      await window.getByRole('tab', { name: 'Fleet' }).click()
      await expect(window.getByTestId('route-globe')).toHaveAttribute('data-view', /./)
      const aircraft = window.getByRole('row', { name: /G-TEST/ })
      await expect(aircraft).toHaveAttribute('data-turns-globe', 'true')
      await watchViews(window)
      await aircraft.hover()
      await expect(aircraft).toHaveAttribute('data-pinned', 'true')
      await expectMoved()
      await aircraft.click()
      await expect(window.getByRole('heading', { name: /G-TEST/ })).toBeVisible()

      await window.getByRole('tab', { name: 'Logbook' }).click()
      await expect(window.getByTestId('list-count-card')).toContainText('flights')
      await expect(window.getByTestId('route-globe')).toHaveAttribute('data-view', /./)
      const flight = window.getByRole('row', { name: /EGLL.*EGCC/ })
      await expect(flight).toHaveAttribute('data-turns-globe', 'true')
      await watchViews(window)
      await flight.hover()
      await expect(flight).toHaveAttribute('data-pinned', 'true')
      await expectMoved()

      // L1 (Callum, 2026-12-20): drag the globe away, and a rest on the pinned row turns it back.
      const globe = await window.getByTestId('route-globe').boundingBox()
      if (!globe) throw new Error('the globe has no box')
      await window.mouse.move(globe.x + globe.width * 0.75, globe.y + globe.height * 0.5)
      await window.mouse.down()
      await window.mouse.move(globe.x + globe.width * 0.6, globe.y + globe.height * 0.4, { steps: 8 })
      await window.mouse.up()
      await watchViews(window)
      await flight.hover()
      await expectMoved()
      await flight.click()
      await expect(window.getByText('EGLL → EGCC')).toBeVisible()
    } finally {
      await cleanup()
    }
  })
}

test('a flight’s badges stay inside their own columns at every list width', async () => {
  const { app, window: page, cleanup } = await launchApp({ userDataDir })
  try {
    // Both seeded flights are free flights; flown online as well, each carries two badges, and the circuits also have ×4 landings.
    const flights = await page.evaluate(() => window.winglog.logbookListCompletedFlights())
    await app.evaluate(
      ({ ipcMain }, flights) => {
        ipcMain.removeHandler('logbook:list-completed-flights')
        ipcMain.handle('logbook:list-completed-flights', () => flights)
      },
      flights.map((flight) => ({ ...flight, flightNumber: 'BAW1234', onlineNetwork: 'vatsim' as const }))
    )
    await page.getByRole('tab', { name: 'Logbook' }).click()
    await expect(page.getByText('VATSIM').last()).toBeVisible()
    for (const width of [800, 860, 880, 960, 1079, 1080, 1280, 1281, 1479, 1480, 1920]) {
      await app.evaluate(
        ({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setContentSize(width, 822),
        width
      )
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      // The window has its new width before the columns have been laid out to it: wait for them to settle.
      const spilling = (): Promise<(string | null)[]> =>
        page.getByTestId('list-column').evaluate(async (column) => {
          // Two frames, so a layout still being changed for this width is not the one read.
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
          return Array.from(column.querySelectorAll('td'))
            .filter((cell) => cell.scrollWidth > cell.clientWidth)
            .map((cell) => cell.textContent)
        })
      await expect.poll(spilling, { message: `cells spilling at ${width} px` }).toEqual([])
    }
  } finally {
    await cleanup()
  }
})

test('explicit globe selection keeps the row openable and reveals the stacked globe', async () => {
  const { app, window, cleanup } = await launchApp({ userDataDir })
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(960, 822))
    await window.getByRole('tab', { name: 'Logbook' }).click()
    const row = window.getByRole('row', { name: /EGLL.*EGCC/ })
    const action = row.getByRole('button', { name: 'Show on globe' })
    await action.focus()
    await action.press('Enter')
    await expect(row).toHaveAttribute('data-pinned', 'true')
    await expect(window.getByTestId('route-globe')).toBeInViewport()
    await expect(window.getByRole('heading', { name: 'Logbook' })).toBeVisible()
    await row.focus()
    await row.press('Enter')
    await expect(window.getByText('EGLL → EGCC').first()).toBeVisible()
  } finally {
    await cleanup()
  }
})

test('touching Show on globe selects the row without opening its detail', async () => {
  const { app, window, cleanup } = await launchApp({ userDataDir })
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(960, 822))
    const session = await window.context().newCDPSession(window)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    await window.getByRole('tab', { name: 'Fleet' }).click()
    const row = window.getByRole('row', { name: /G-TEST/ })
    const action = row.getByRole('button', { name: 'Show on globe' })
    const target = (await action.boundingBox())!
    expect(target.width).toBeGreaterThanOrEqual(32)
    expect(target.height).toBeGreaterThanOrEqual(32)
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: target.x + target.width / 2, y: target.y + target.height / 2 }]
    })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(row).toHaveAttribute('data-pinned', 'true')
    await expect(window.getByTestId('route-globe')).toBeInViewport()
    await expect(window.getByRole('heading', { name: 'Fleet' })).toBeVisible()
  } finally {
    await cleanup()
  }
})

test('a flight is a map page: the sheet scrolls up over the map, which stays put, down to the receipts (glass-map-pages.md step 2)', async () => {
  const { app, window, cleanup } = await launchApp({ userDataDir })
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 800))
    await window.getByRole('tab', { name: 'Logbook' }).click()
    await window.getByRole('row', { name: /EGLL.*EGCC/ }).click()
    const sheet = window.getByTestId('flight-sheet')
    await expect(sheet).toBeVisible()
    // The headline floats on the map with the flight's actions; the map fills the page under it.
    const headline = window.getByTestId('flight-headline')
    await expect(headline.getByRole('button', { name: 'Track tools' })).toBeVisible()
    const map = window.locator('.maplibregl-map').first()
    const mapBefore = await map.boundingBox()
    const sheetBefore = await sheet.boundingBox()
    expect(mapBefore && sheetBefore).toBeTruthy()
    // At rest the sheet starts below the map's top part, leaving the route in view above it.
    expect(sheetBefore!.y).toBeGreaterThan(mapBefore!.y + 300)

    // The mouse wheel over the sheet scrolls the page, though the scroller lets clicks through to the map.
    await window.mouse.move(sheetBefore!.x + 40, sheetBefore!.y + 40)
    await window.mouse.wheel(0, 200)
    await expect.poll(async () => (await sheet.boundingBox())!.y).toBeLessThan(sheetBefore!.y - 100)
    expect(await map.boundingBox()).toEqual(mapBefore)

    // Scroll down to the receipts: the sheet moves up, the map doesn't.
    const receipts = sheet.getByRole('region', { name: 'Ground services' })
    await receipts.scrollIntoViewIfNeeded()
    await expect(receipts).toBeInViewport()
    const sheetAfter = await sheet.boundingBox()
    expect(sheetAfter!.y).toBeLessThan(sheetBefore!.y)
    expect(await map.boundingBox()).toEqual(mapBefore)
  } finally {
    await cleanup()
  }
})

// v2-polish step 4: the headline grew when the airports' names arrived after the page, and the map framed the flight a second time.
test('a flight’s headline is the same size from the moment it shows, at a wide and a narrow window', async () => {
  const { app, window, cleanup } = await launchApp({ userDataDir })
  try {
    for (const width of [1280, 760]) {
      await app.evaluate(
        ({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 900),
        width
      )
      await window.getByRole('tab', { name: 'Logbook' }).click()
      const row = window.getByRole('row', { name: /EGLL.*EGCC/ })
      await expect(row).toBeVisible()
      // Every size the headline takes, sampled on each frame from before the click.
      await window.evaluate(() => {
        const sizes = new Set<string>()
        ;(globalThis as { headlineSizes?: Set<string> }).headlineSizes = sizes
        const sample = (): void => {
          const headline = document.querySelector<HTMLElement>('[data-testid=flight-headline]')
          if (headline) sizes.add(`${headline.offsetWidth}x${headline.offsetHeight}`)
          requestAnimationFrame(sample)
        }
        sample()
      })
      await row.click()
      await expect(window.getByTestId('flight-headline')).toContainText(/Heathrow.* to .*Manchester/)
      await expect(window.locator('.maplibregl-marker')).toBeVisible()
      const sizes = await window.evaluate(() => [
        ...((globalThis as { headlineSizes?: Set<string> }).headlineSizes ?? [])
      ])
      expect(sizes).toHaveLength(1)
      await window.getByRole('button', { name: 'Back to Logbook' }).click()
    }
  } finally {
    await cleanup()
  }
})

test('browses to a completed flight, sees its landing/track detail, and deletes it', async () => {
  const { window, cleanup } = await launchApp({ userDataDir })
  try {
    await window.getByRole('tab', { name: 'Logbook' }).click()
    await expect(window.getByRole('heading', { name: 'Logbook' })).toBeVisible()
    // The totals stack in the count card at the top right, over the globe (board 12).
    await expect(window.getByTestId('list-count-card')).toContainText('flights')

    // The seeded flight — G-TEST, EGLL -> EGCC
    const row = window.getByRole('row', { name: /EGLL.*EGCC/ })
    await expect(row).toBeVisible()
    await row.click()

    // Flight detail: header, landing card (real captured landing data), and the map
    await expect(window.getByText('EGLL → EGCC')).toBeVisible()
    await expect(window.getByRole('heading', { name: /^Landing/ })).toBeVisible()
    await expect(window.getByText('Touchdown rate')).toBeVisible()
    await expect(window.getByRole('heading', { name: /Landing · .* 23R/ })).toBeVisible()

    // The score kept on the landing when it was captured (landing-score-on-row.md), and its breakdown.
    const card = window.getByRole('region', { name: 'Landing', exact: true })
    await expect(card.getByText('of 100')).toBeVisible()
    await expect(card.getByText('Not scored yet')).toHaveCount(0)
    await card.getByRole('button', { name: 'Score breakdown' }).click()
    await expect(window.getByRole('dialog').getByText('Vertical speed', { exact: true })).toBeVisible()
    await window.keyboard.press('Escape')
    await expect(window.getByRole('dialog')).toHaveCount(0)

    // "Fill gaps from the flight plan": the seeded flight has no OFP, so the app says there is no route to follow
    // (the gap logic itself is unit-tested against flight 239's real route).
    // The three track tools sit behind one Track tools menu (v2).
    await window.getByRole('button', { name: 'Track tools' }).click()
    await window.getByRole('button', { name: 'Fill gaps from the flight plan' }).click()
    await expect(window.getByText('This flight has no flight plan route to follow.')).toBeVisible()

    // Delete — the confirm button shares its accessible name with the trigger that opened
    // it, so the second click is scoped to the dialog itself, rather than a bare role query
    // that could still resolve the original page button for a moment.
    await window.getByRole('button', { name: 'Delete flight' }).click()
    const confirmDialog = window.getByRole('alertdialog')
    await expect(confirmDialog.getByRole('heading', { name: 'Delete this flight?' })).toBeVisible()
    await confirmDialog.getByRole('button', { name: 'Delete flight' }).click()
    // The seeded flight is its aircraft's latest, so deleting it also asks where the aircraft should be parked.
    await expect(
      window.getByRole('alertdialog').getByRole('heading', { name: 'Where should the aircraft be parked?' })
    ).toBeVisible()
    await window
      .getByRole('alertdialog')
      .getByRole('button', { name: /^Keep at / })
      .click()
    await expect(confirmDialog).toBeHidden()

    // Navigating away unmounts FlightDetail's FlightMap (a real maplibre-gl/WebGL map) —
    // a generous timeout here, since that teardown plus flightDelete's IPC round trip and
    // LogbookView's own four-way reload() all take measurably longer on a loaded CI runner
    // than locally. Only this flight is gone — the other seeded flight (G-CIRC, used by
    // the Landings sub-tab test below) is untouched, so the list isn't empty.
    await expect(window.getByRole('heading', { name: 'Logbook' })).toBeVisible({ timeout: 15_000 })
    await expect(window.getByRole('row', { name: /EGLL.*EGCC/ })).toHaveCount(0)
  } finally {
    await cleanup()
  }
})

test("browses the Landings sub-tab and switches between a flight's several landings (winglog-backend docs/plans/multiple-landings.md)", async () => {
  const { window, cleanup } = await launchApp({ userDataDir })
  try {
    await window.getByRole('tab', { name: 'Logbook' }).click()
    await expect(window.getByRole('heading', { name: 'Logbook' })).toBeVisible()

    // The seeded circuits flight (G-CIRC, VHHH) shows a ×N badge next to its score, on the
    // default Flights tab.
    const circuitsRow = window.getByRole('row', { name: /G-CIRC/ })
    await expect(circuitsRow).toBeVisible()
    await expect(circuitsRow.getByText(/×\d/)).toBeVisible()

    // The Landings sub-tab lists every touchdown across the fleet, not one row per flight.
    await window.getByRole('tab', { name: 'Landings' }).click()
    await expect(window.getByRole('columnheader', { name: /Touchdown rate/ })).toBeVisible()
    const touchdownRate = window.getByRole('columnheader', { name: /Touchdown rate/ })
    await touchdownRate.click()
    await expect(touchdownRate).toHaveAttribute('aria-sort', 'ascending')
    const landingRows = window.getByRole('row', { name: /G-CIRC/ })
    await expect(landingRows).toHaveCount(4)

    // Clicking a landing opens its flight, same as clicking a flight row does.
    await landingRows.first().click()
    await expect(window.getByText('G-CIRC')).toBeVisible()
    await expect(window.getByRole('heading', { name: /^Landing/ })).toBeVisible()

    // Several landings on one flight: a tab per touchdown, defaulting to the final one.
    // Scoped to the card's own labeled tablist — the app's top-level nav uses role="tab"
    // too, and an unscoped query would pick those up as well. Selected by position, not by
    // name: several of this real flight's touch-and-goes share the same runway and (thanks
    // to instant-mode replay compressing the whole flight into a few real seconds) the same
    // to-the-minute touchdown time, so labels aren't guaranteed unique here the way they
    // would be across a real flight's actual elapsed time.
    const landingTabs = window.getByRole('tablist', { name: 'Select landing' }).getByRole('tab')
    await expect(landingTabs).toHaveCount(4)
    await expect(landingTabs.last()).toHaveAttribute('data-state', 'active') // defaults to final
    await landingTabs.first().click()
    await expect(landingTabs.first()).toHaveAttribute('data-state', 'active')
    await expect(landingTabs.last()).toHaveAttribute('data-state', 'inactive')
    await window.getByRole('button', { name: 'Back to logbook' }).click()
    await expect(window.getByRole('tab', { name: 'Landings' })).toHaveAttribute('aria-selected', 'true')
    await expect(touchdownRate).toHaveAttribute('aria-sort', 'ascending')
  } finally {
    await cleanup()
  }
})

test('a stacked Logbook puts its totals on one line beside the preview actions', async () => {
  const { app, window: page, cleanup } = await launchApp({ userDataDir })
  try {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('logbook:get-stats')
      // Long totals: the line has to hold them.
      ipcMain.handle('logbook:get-stats', () => ({
        totalFlights: 12_408,
        totalBlockMinutes: 1_482_000,
        totalNm: 8_215_330
      }))
    })
    await page.reload()
    await page.getByRole('tab', { name: 'Logbook' }).click()
    const card = page.getByTestId('list-count-card')
    const globe = page.getByRole('button', { name: 'View globe' })
    const table = page.getByRole('table')
    for (const width of [760, 960, 1079, 1080, 1280]) {
      await app.evaluate(
        ({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 773),
        width
      )
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      await expect(card).toContainText('12,408')
      await expect(card).toContainText('8,215,330')
      if (width >= 1080) {
        await expect(globe).toBeHidden()
        continue
      }
      await expect(globe).toBeVisible()
      const [totals, button, rows] = await Promise.all([
        card.boundingBox(),
        globe.boundingBox(),
        table.boundingBox()
      ])
      if (width === 960) expect(rows!.y).toBeLessThan(240)
      expect(totals!.x + totals!.width).toBeLessThanOrEqual(width)
      if (width >= 960) {
        expect(Math.abs(totals!.y + totals!.height / 2 - (button!.y + button!.height / 2))).toBeLessThan(8)
        expect(totals!.x).toBeLessThan(button!.x)
      }
    }
    // German's longer words wrap rather than push the page sideways.
    await page.evaluate(() => window.winglog.settingsSetAppLanguage('de'))
    await page.reload()
    await page.getByRole('tab', { name: 'Logbuch' }).click()
    for (const width of [760, 960]) {
      await app.evaluate(
        ({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 773),
        width
      )
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      await expect(card).toBeVisible()
      const box = (await card.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    }
    await page.evaluate(() => window.winglog.settingsSetAppLanguage('en'))
    await page.reload()
    await page.getByRole('tab', { name: 'Logbook' }).click()

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(960, 773))
    await page.getByRole('tab', { name: 'Stats' }).click()
    await expect(card).toHaveCount(0)
    await page.getByRole('tab', { name: 'Landings' }).click()
    await expect(card).toBeVisible()
  } finally {
    await cleanup()
  }
})
