import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'
import { electronBinary } from './electron-binary'
import { HOME_STATS, ROUTE_MAP } from '../src/renderer/src/home/test-home-data'

/**
 * Home as the first page (DevVault Projects/WingLog/plans/home-page.md, step 2): a fresh
 * install opens on it, its empty logbook shown as the page at zero with Open Dispatch
 * first, the totals open the Logbook's Stats tab, and a launch with a flight planned opens
 * on Track instead.
 */
test('a fresh install opens on Home at zero, and its totals open the Stats tab', async () => {
  const { app, window, cleanup } = await launchApp()
  try {
    await expect(window.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
    const totals = window.getByRole('button', { name: /flights/ })
    await expect(totals.getByText('WingLog', { exact: true })).toBeVisible()
    const headerMark = window.locator('header [data-slot="winglog-mark"]')
    for (const width of [760, 1280]) {
      await app.evaluate(
        ({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 740),
        width
      )
      await expect.poll(() => window.evaluate(() => innerWidth)).toBe(width)
      if (width === 760) await expect(headerMark).toBeHidden()
      else await expect(headerMark).toBeInViewport({ ratio: 1 })
      const tabs = window.locator('header [role="tab"]')
      const tabTops = await tabs.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top))
      expect(new Set(tabTops).size).toBe(1)
    }
    await expect(totals).toContainText('Your records start with your first flight')
    await expect(window.getByRole('img', { name: '0 routes on the globe' })).toBeVisible()
    await expect(
      window.getByText('None yet. Plan your first flight in Dispatch, then fly it with WingLog open.')
    ).toBeVisible()

    await window.getByRole('button', { name: 'Open Dispatch' }).click()
    await expect(window.getByRole('tab', { name: 'Dispatch' })).toHaveAttribute('aria-selected', 'true')

    await window.getByRole('tab', { name: 'Home' }).click()
    await totals.click()
    await expect(window.getByRole('tab', { name: 'Logbook' })).toHaveAttribute('aria-selected', 'true')
    await expect(window.getByRole('tab', { name: 'Stats' })).toHaveAttribute('aria-selected', 'true')
    await expect(window.getByText('Records and charts start with your first flight.')).toBeVisible()
  } finally {
    await cleanup()
  }
})

test('a launch with a flight planned opens on Track, and Home shows it as the flight now', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-home-'))
  try {
    const first = await launchApp({ userDataDir })
    try {
      await first.window.evaluate(async () => {
        const aircraft = await window.winglog.aircraftCreate({ registration: 'G-HOME', icaoType: 'A320' })
        await window.winglog.flightCreate({ aircraftId: aircraft.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      })
    } finally {
      await first.cleanup()
    }

    const second = await launchApp({ userDataDir })
    try {
      const page = second.window
      // The flight left planned when WingLog closed: the app opens on Track (the start page, checked before the
      // question is answered, since Keep it shows Track too), and asks whether to keep it.
      await expect(page.getByRole('tab', { name: 'Track', includeHidden: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await page
        .getByRole('alertdialog', { name: 'Continue this flight?' })
        .getByRole('button', { name: 'Keep it' })
        .click()
      await expect(page.getByRole('tab', { name: 'Track' })).toHaveAttribute('aria-selected', 'true')
      await page.getByRole('tab', { name: 'Home' }).click()
      await expect(page.getByRole('heading', { name: 'Flight now' })).toBeVisible()
      await expect(page.getByText('Planned', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Open Track' }).click()
      await expect(page.getByRole('tab', { name: 'Track' })).toHaveAttribute('aria-selected', 'true')
    } finally {
      await second.cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})

/**
 * A logbook with a completed flight in it (the same seed logbook.spec.ts uses: the committed replay fixture
 * written to a real database file): Home shows its totals and a route on the globe, and the totals open
 * the Logbook's Stats tab with the records.
 */
test('a seeded logbook shows its totals on Home, and they open the Stats tab with its records', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-home-seeded-'))
  try {
    execFileSync(
      electronBinary(),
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
          WINGLOG_E2E_SEED_DB_PATH: join(userDataDir, 'winglog.db')
        },
        stdio: 'inherit'
      }
    )
    const { app, window, cleanup } = await launchApp({ userDataDir })
    try {
      await expect(window.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
      const totals = window.getByRole('button', { name: /flights/ })
      await expect(totals).not.toContainText('Your records start with your first flight')
      // The seed's two flights: their figures, not just that the empty page is gone.
      await expect(totals).toContainText(/2\s*flights/)
      await expect(totals).toContainText(/131\s*nm/)
      await expect(totals).toContainText('3 airports · 2 aircraft')
      await expect(window.getByRole('img', { name: '1 route on the globe' })).toBeVisible()
      await expect(window.getByRole('heading', { name: 'Last flight' })).toBeVisible()
      await expect(window.getByText('None yet. Plan your first flight in Dispatch')).toHaveCount(0)

      for (const width of [1280, 960, 852, 801, 800, 799, 760]) {
        await app.evaluate(
          ({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setContentSize(width, 822),
          width
        )
        await expect.poll(() => window.evaluate(() => innerWidth)).toBe(width)
        await expect
          .poll(async () => {
            const [left, pane] = await Promise.all([
              totals.boundingBox(),
              window.getByTestId('home-flight-pane').boundingBox()
            ])
            if (!left || !pane) return false
            return pane.x - left.x - left.width >= 16 || pane.y - left.y - left.height >= 16
          })
          .toBe(true)
      }

      await totals.click()
      await expect(window.getByRole('tab', { name: 'Logbook' })).toHaveAttribute('aria-selected', 'true')
      await expect(window.getByRole('tab', { name: 'Stats' })).toHaveAttribute('aria-selected', 'true')
      await expect(window.getByRole('heading', { name: 'Records' })).toBeVisible()
      await expect(window.getByTestId('record-longestFlight')).toContainText('EGLL')
      await expect(window.getByTestId('record-firstFlight')).toBeVisible()
      await expect(window.getByText('Records and charts start with your first flight.')).toHaveCount(0)
    } finally {
      await cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})

test('each suggestion on Home opens Dispatch with its own two airports', async () => {
  const { app, window, cleanup } = await launchApp()
  try {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('logbook:suggestions')
      ipcMain.handle('logbook:suggestions', () => ({
        from: 'EGLL',
        fromPosition: { lat: 51.47, lon: -0.46 },
        suggestions: ['EGCC', 'KJFK'].map((icao) => ({
          icao,
          flights: 2,
          averageBlockMinutes: null,
          lastFlownUtc: null
        }))
      }))
    })
    await window.reload()
    for (const icao of ['EGCC', 'KJFK']) {
      await window.getByRole('tab', { name: 'Home' }).click()
      await window.getByTestId('home-flight-pane').getByRole('button', { name: icao }).click()
      await expect(window.getByRole('tab', { name: 'Dispatch' })).toHaveAttribute('aria-selected', 'true')
      const values = await window
        .getByRole('textbox')
        .evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value))
      expect(values).toEqual(expect.arrayContaining(['EGLL', icao]))
    }
  } finally {
    await cleanup()
  }
})

/**
 * The current airport is never behind a panel when Home opens, whichever of the facts the totals box carries (DevVault
 * Projects/WingLog/plans/glass-round-5-polish.md, step 2).
 */
test('the current airport and its ring stay clear of the panels, with every fact', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    const facts = Object.entries(HOME_STATS.records).filter(
      ([key]) => key !== 'busiestMonth' && key !== 'smoothestLanding'
    )
    const show = async (fact: (typeof facts)[number]) => {
      const stats = {
        ...HOME_STATS,
        records: Object.fromEntries(
          Object.keys(HOME_STATS.records).map((key) => [key, key === fact[0] ? fact[1] : null])
        )
      }
      await app.evaluate(
        ({ ipcMain }, { stats, routeMap }) => {
          const answer = (channel: string, value: unknown) => {
            ipcMain.removeHandler(channel)
            ipcMain.handle(channel, () => value)
          }
          answer('logbook:stats', stats)
          answer('logbook:route-map', routeMap)
          answer('logbook:suggestions', {
            from: 'EGLL',
            fromPosition: { lat: 51.4706, lon: -0.461941 },
            suggestions: []
          })
        },
        { stats, routeMap: ROUTE_MAP }
      )
      await page.reload()
      await page.getByRole('tab', { name: /^(Home|Start|Übersicht)$/ }).click()
    }
    const clear = () =>
      page.getByTestId('route-globe').evaluate((canvas) => {
        const [x, y] = (canvas.getAttribute('data-current') ?? '').split(' ').map(Number)
        const box = canvas.getBoundingClientRect()
        const ring = 8
        if (x! - ring < 0 || y! - ring < 0 || x! + ring > box.width || y! + ring > box.height) return 'off'
        const covering = [...document.querySelectorAll('[data-home-globe-panel]')].filter((panel) => {
          const rect = panel.getBoundingClientRect()
          return (
            box.left + x! - ring < rect.right &&
            box.left + x! + ring > rect.left &&
            box.top + y! - ring < rect.bottom &&
            box.top + y! + ring > rect.top
          )
        })
        if (covering.length > 0) return 'covered'
        const label = (canvas.getAttribute('data-current-label') ?? '').split(' ').map(Number)
        if (label.length !== 4) return 'no code written'
        const [left, top, right, bottom] = label as [number, number, number, number]
        const hidden = [...document.querySelectorAll('[data-home-globe-panel]')].some((panel) => {
          const rect = panel.getBoundingClientRect()
          return (
            box.left + left < rect.right &&
            box.left + right > rect.left &&
            box.top + top < rect.bottom &&
            box.top + bottom > rect.top
          )
        })
        return hidden ? 'code covered' : 'clear'
      })
    const check = async (width: number, fact: string) => {
      await app.evaluate(
        ({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 773),
        width
      )
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      await expect.poll(clear, { message: `${fact} at ${width}` }).toBe('clear')
    }
    for (const fact of facts) {
      await show(fact)
      await expect(page.getByTestId('route-globe')).toHaveAttribute('data-current', /\d/)
      for (const width of [760, 799, 1280]) await check(width, fact[0])
    }
    await page.evaluate(() => window.winglog.settingsSetAppLanguage('de'))
    await show(facts.find(([key]) => key === 'longestFlight')!)
    for (const width of [800, 960, 1280]) await check(width, 'German longest flight')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(overflow).toBe(0)
  } finally {
    await cleanup()
  }
})
