import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp } from './launch-app'
import { FakeBeyondAtcServer, LARGE_REAL_SNAPSHOT } from './beyondatc-server'
import { FakeGsxRemoteServer, VHHH_BOOT_SNAPSHOT } from './gsx-remote-server'
import { PLAN } from './offline-ofp'

/**
 * Track, BeyondATC and Ground services at phone and tablet widths (winglog-backend's
 * docs/plans/live-data-seam.md, D): a narrow WingLog window on a second monitor now, and the
 * LAN remote's screens later. Layout can't be checked in jsdom, so this runs the real app.
 * Before this, the header's seven labelled tabs were ~1,010 px wide and pushed every page
 * sideways at any width below that.
 */
/**
 * Resizes the window and waits for the page to have the new width. The resize lands after the call returns, later on Linux, and a layout
 * read before it is the old width's: a locator that is visible at both widths passes meanwhile. Only the width is waited for, since a
 * screen shorter than the height asked for caps the height.
 */
async function setWidth(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size.width, size.height),
    {
      width,
      height
    }
  )
  const page = await app.firstWindow()
  // A pixel either way for a scaled display; then two frames, so the layout has followed the new width.
  await page.waitForFunction((asked) => Math.abs(window.innerWidth - asked) <= 1, width)
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )
}

/**
 * Nothing scrolls sideways: not the window, not the header, not the tab row inside it, not the
 * page area under it. The tab row is checked on its own because it scrolls inside itself
 * (min-w-0, overflow-x-auto), so the header never overflows even when the row does — real
 * bug, v1.4.0: at 360 px the row was 16 px short on Linux and Settings was half off screen.
 */
async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement
    const header = document.querySelector('header')!
    const tabs = header.querySelector('[role="tablist"]')!
    const content = header.nextElementSibling as HTMLElement
    return {
      document: doc.scrollWidth - doc.clientWidth,
      header: header.scrollWidth - header.clientWidth,
      tabs: tabs.scrollWidth - tabs.clientWidth,
      content: content.scrollWidth - content.clientWidth
    }
  })
  expect(overflow).toEqual({ document: 0, header: 0, tabs: 0, content: 0 })
}

/**
 * Opens a page that is folded behind More in a narrow window (winglog-backend docs/plans/v2-design.md, D9). The More button carries the
 * name of the folded page you are on, so it is found by being the header's popover button, not by its label.
 *
 * @param page The window.
 * @param name The page's name.
 */
async function openFromMore(page: Page, name: string): Promise<void> {
  await page.locator('header button[aria-haspopup="dialog"]').click()
  await page.getByRole('button', { name, exact: true }).click()
}

for (const [width, height] of [
  [360, 780],
  [768, 1024]
] as const) {
  test(`Track, BeyondATC and Ground services fit a ${width} px window`, async () => {
    const beyondAtc = await FakeBeyondAtcServer.start()
    const gsx = await FakeGsxRemoteServer.start()
    const { app, window: page, cleanup } = await launchApp({ env: beyondAtc.env })
    try {
      await page.evaluate((port) => {
        const api = (globalThis as unknown as Window).winglog
        return Promise.all([
          api.settingsSetBeyondAtc({ enabled: true, host: '127.0.0.1' }),
          api.settingsSetGsxRemote({ enabled: true, host: '127.0.0.1', port })
        ])
      }, gsx.port)
      await beyondAtc.waitForConnection()
      await gsx.waitForConnection()
      beyondAtc.sendLines(...LARGE_REAL_SNAPSHOT)
      gsx.sendSnapshot(VHHH_BOOT_SNAPSHOT)
      await page.reload()
      await setWidth(app, width, height)

      // Below 800 px Home, Fleet, Schedule, Dispatch, Track and Logbook stay in the bar and the rest (Ground services, BeyondATC, Settings) are behind
      // More: the whole bar fits, with nothing scrolled.
      await expect(page.getByRole('tab')).toHaveCount(6)
      await expect(page.locator('header button[aria-haspopup="dialog"]')).toBeInViewport({ ratio: 1 })
      await expectNoHorizontalScroll(page)

      await page.getByRole('tab', { name: 'Track' }).click()
      await expect(page.getByRole('button', { name: 'Free flight' })).toBeInViewport()
      await expectNoHorizontalScroll(page)

      await openFromMore(page, 'BeyondATC')
      await expect(page.getByRole('button', { name: 'Request IFR Clearance' })).toBeInViewport()
      await expect(page.getByRole('textbox', { name: 'COM1 frequency' })).toBeVisible()
      await expectNoHorizontalScroll(page)

      await openFromMore(page, 'Ground services')
      await expect(page.getByText('GSX Menu')).toBeInViewport()
      await expectNoHorizontalScroll(page)

      // Dispatch and Settings in glass (glass-shell.md step 5): their panels fit too.
      await page.getByRole('tab', { name: 'Dispatch' }).click()
      await expect(page.getByRole('heading', { name: 'Plan a flight' })).toBeInViewport()
      await expectNoHorizontalScroll(page)

      await openFromMore(page, 'Settings')
      await expect(page.getByRole('combobox', { name: 'Settings page' })).toBeInViewport()
      await expect(page.getByRole('heading', { name: 'General' })).toBeInViewport()
      await expectNoHorizontalScroll(page)

      // The sim word and its lights are still in the window (whether the sim is running here doesn't matter).
      await expect(page.locator('header').getByText('Sim', { exact: true })).toBeInViewport({ ratio: 1 })
    } finally {
      await cleanup()
      await beyondAtc.stop()
      await gsx.stop()
    }
  })
}

test('at the default window width every tab label sits on one line, under its underline', async () => {
  // Real bug: lg:not-sr-only reset white-space, so "Ground services" wrapped onto
  // two lines and the active tab's underline ran through "services".
  const gsx = await FakeGsxRemoteServer.start()
  const beyondAtc = await FakeBeyondAtcServer.start()
  const { app, window: page, cleanup } = await launchApp({ env: beyondAtc.env })
  try {
    await page.evaluate((port) => {
      const api = (globalThis as unknown as Window).winglog
      return Promise.all([
        api.settingsSetBeyondAtc({ enabled: true, host: '127.0.0.1' }),
        api.settingsSetGsxRemote({ enabled: true, host: '127.0.0.1', port })
      ])
    }, gsx.port)
    await gsx.waitForConnection()
    await beyondAtc.waitForConnection()
    await page.reload()
    await setWidth(app, 1100, 720)
    await page.getByRole('tab', { name: 'Ground services' }).click()
    const heights = await page
      .getByRole('tab')
      .evaluateAll((tabs) => tabs.map((tab) => tab.getBoundingClientRect().height))
    expect(heights.length).toBe(9)
    expect(new Set(heights).size).toBe(1)
    // The tab's own text (v2: no icon and no inner span) stays on one line.
    const tab = page.getByRole('tab', { name: 'Ground services' })
    // The tab itself is the header's full 56 px (glass-shell.md step 3), so count the label's lines rather than measure the tab.
    expect(await tab.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap')
    const lines = await tab.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
    })
    expect(lines).toBe(1)
  } finally {
    await cleanup()
    await gsx.stop()
    await beyondAtc.stop()
  }
})

test('the wrap rule: one width for the whole app, with the pages stacked in the phone’s order below it', async () => {
  const gsx = await FakeGsxRemoteServer.start()
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.evaluate((port) => {
      const api = (globalThis as unknown as Window).winglog
      return api.settingsSetGsxRemote({ enabled: true, host: '127.0.0.1', port })
    }, gsx.port)
    await gsx.waitForConnection()
    gsx.sendSnapshot(VHHH_BOOT_SNAPSHOT)
    await page.reload()

    const topOf = async (name: string): Promise<number> =>
      (await page.getByRole('region', { name }).boundingBox())!.y
    const leftOf = async (name: string): Promise<number> =>
      (await page.getByRole('region', { name }).boundingBox())!.x

    // Wide: the services on the left, the routines and commands on the right.
    await setWidth(app, 1200, 900)
    await page.getByRole('tab', { name: 'Ground services' }).click()
    await expect(page.getByRole('region', { name: 'Services' })).toBeVisible()
    expect(await leftOf('Services')).toBeLessThan(await leftOf('Routines'))
    expect(await leftOf('Commands')).toBeGreaterThan(await leftOf('Services'))
    await expect(page.getByText('Stand diagram unavailable at this position.')).toBeVisible()
    const services = (await page.getByRole('region', { name: 'Services' }).boundingBox())!
    expect((await leftOf('Routines')) - services.x - services.width).toBeLessThan(32)

    // Narrow: one column, Routines, then Services, then Commands.
    await setWidth(app, 760, 1100)
    await expect(page.getByRole('region', { name: 'Services' })).toBeVisible()
    expect(await topOf('Routines')).toBeLessThan(await topOf('Services'))
    expect(await topOf('Services')).toBeLessThan(await topOf('Commands'))
    expect(await leftOf('Routines')).toBeCloseTo(await leftOf('Services'), 0)

    // Settings: the list of pages down the side when wide, a picker above the page when narrow.
    await setWidth(app, 1200, 900)
    await page.getByRole('tab', { name: 'Settings' }).click()
    await expect(page.getByRole('combobox', { name: 'Settings page' })).toBeHidden()
    await expect(page.getByRole('tab', { name: 'General' })).toBeVisible()
    await setWidth(app, 760, 900)
    await expect(page.getByRole('combobox', { name: 'Settings page' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'General' })).toBeHidden()
  } finally {
    await cleanup()
    await gsx.stop()
  }
})

test('at 760 px with no add-ons set up, Settings stays a tab and there is no More', async () => {
  // glass-shell.md step 3, glass round 4 decision 2: More shows only when it would hold two or more pages.
  const { app, window: page, cleanup } = await launchApp()
  try {
    await setWidth(app, 760, 900)
    await expect(page.getByRole('tab', { name: 'Settings', exact: true })).toBeVisible()
    await expect(page.locator('header button[aria-haspopup="dialog"]')).toHaveCount(0)
    await expectNoHorizontalScroll(page)
  } finally {
    await cleanup()
  }
})

test('Track is a map page: the map fills the window under the header, and its cards, buttons and readout never overlap', async () => {
  // glass-map-pages.md step 1, board 09: the cards float over the map's top left (spanning it at 760), the map's buttons sit at the top
  // right (below the cards at 760), the readout at the bottom left and Key at the bottom right.
  const {
    app,
    window: page,
    cleanup
  } = await launchApp({
    env: {
      WINGLOG_E2E_FIXTURE: `${process.cwd()}/src/main/tracking/__fixtures__/tier2-vfr-no-ofp-short-hop.ndjson`,
      WINGLOG_E2E_REPLAY_MODE: 'paced',
      WINGLOG_E2E_REPLAY_SPEED: '1'
    }
  })
  const box = async (testId: string): Promise<{ x: number; y: number; width: number; height: number }> => {
    const rect = await page.getByTestId(testId).boundingBox()
    if (!rect) throw new Error(`${testId} is not on screen`)
    return rect
  }
  const apart = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number }
  ): boolean => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
  try {
    await page.getByRole('tab', { name: 'Track' }).click()
    await expect(page.getByText('Flying something already?')).toBeVisible()
    for (const [width, height] of [
      [1280, 800],
      [760, 1000]
    ] as const) {
      await setWidth(app, width, height)
      await expect(page.getByTestId('map-readout')).toBeVisible()
      // Wait for the cards' height to reach the overlays (a ResizeObserver).
      await page.waitForTimeout(300)
      const header = await page.locator('header').first().boundingBox()
      const map = await page.locator('.maplibregl-map').first().boundingBox()
      expect(map && header).toBeTruthy()
      expect(Math.abs(map!.y - (header!.y + header!.height))).toBeLessThanOrEqual(1)
      // The window's real height: a screen smaller than the size asked for clamps it.
      const innerHeight = await page.evaluate(() => window.innerHeight)
      expect(Math.abs(map!.y + map!.height - innerHeight)).toBeLessThanOrEqual(1)
      expect(map!.width).toBeGreaterThanOrEqual((await page.evaluate(() => window.innerWidth)) - 1)
      const cards = await box('track-cards')
      const controls = await box('map-controls')
      const readout = await box('map-readout')
      expect(apart(cards, controls)).toBe(true)
      expect(apart(cards, readout)).toBe(true)
      expect(apart(controls, readout)).toBe(true)
      await expectNoHorizontalScroll(page)
    }
  } finally {
    await cleanup()
  }
})

test('all nine tabs keep to one line at every width, in the longest languages too', async () => {
  test.setTimeout(60_000)
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.evaluate(async () => {
      const api = (globalThis as unknown as Window).winglog
      await api.settingsSetGsxRemote({ enabled: true, host: '127.0.0.1', port: 9 })
      await api.settingsSetBeyondAtc({ enabled: true, host: '127.0.0.1' })
    })
    for (const language of ['en', 'de', 'fr', 'ru'] as const) {
      await page.evaluate(
        (value) => (globalThis as unknown as Window).winglog.settingsSetAppLanguage(value),
        language
      )
      await page.reload()
      for (const width of [760, 800, 852, 960, 1024, 1100, 1280, 852]) {
        await setWidth(app, width, 740)
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
        await expect
          .poll(
            () => page.locator('header').evaluate((node) => Math.round(node.getBoundingClientRect().height)),
            { message: `${language} at ${width} px` }
          )
          .toBeLessThan(60)
        await expectNoHorizontalScroll(page)
      }
    }
  } finally {
    await cleanup()
  }
})

/** A long flight with three step climbs, the last two a short leg apart so that their labels can't both be shown at once. */
const STEPPED_OFP = JSON.stringify({
  ...JSON.parse(PLAN.ofpJson),
  navlog: {
    fix: [
      ['EGLL', -0.5, 0],
      ['TOC', 2, 31000],
      ['ALPHA', 12, 31000],
      ['CLB1', 14, 33000],
      ['BRAVO', 30, 33000],
      ['CLB2', 31, 35000],
      ['CHARL', 32, 35000],
      ['CLB3', 33, 37000],
      ['TOD', 55, 37000],
      ['EDDF', 60, 0]
    ].map(([ident, lon, altitude]) => ({ ident, pos_long: lon, pos_lat: 50, altitude_feet: altitude }))
  }
})

test('the route profile names each step climb, its labels never over each other or off the panel', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    const aircraft = await page.evaluate(() =>
      window.winglog.aircraftCreate({ registration: 'G-DISP', icaoType: 'A320', currentIcao: 'EGLL' })
    )
    await app.evaluate(
      ({ ipcMain }, ofp) => {
        ipcMain.removeHandler('dispatch:fetch-ofp')
        ipcMain.handle('dispatch:fetch-ofp', () => ofp)
      },
      { ...PLAN, matchedAircraftId: aircraft.id, ofpJson: STEPPED_OFP }
    )
    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await page.getByRole('button', { name: 'Fetch latest OFP' }).click()
    await page.getByRole('button', { name: 'Fly', exact: true }).click()
    await page.getByRole('tab', { name: 'Track' }).click()
    await page.getByRole('button', { name: 'Profile' }).click()

    const panel = page.getByTestId('route-profile')
    const arrows = page.getByTestId('route-profile-step')
    const labels = page.getByTestId('route-profile-step-label')
    /** Every label shown is inside the panel and clear of the others. */
    const expectLabelsClear = async (): Promise<void> => {
      const bounds = (await panel.boundingBox())!
      const boxes = []
      for (const label of await labels.all()) boxes.push((await label.boundingBox())!)
      boxes.sort((a, b) => a.x - b.x)
      for (const [index, box] of boxes.entries()) {
        expect(box.x).toBeGreaterThanOrEqual(bounds.x)
        expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width)
        const next = boxes[index + 1]
        if (next) expect(box.x + box.width).toBeLessThanOrEqual(next.x)
      }
    }

    for (const [width, height] of [
      [1280, 800],
      [760, 1000],
      [360, 780]
    ] as const) {
      await setWidth(app, width, height)
      await expect(arrows).toHaveCount(3)
      // The row's width reaches the labels through a ResizeObserver.
      await page.waitForTimeout(300)
      await expectLabelsClear()
      // Each arrow shows its own fix and level, whether by keyboard or by the mouse.
      for (const [index, fix] of ['ALPHA', 'BRAVO', 'CHARL'].entries()) {
        await arrows.nth(index).focus()
        await expect(labels.filter({ hasText: new RegExp(`^${fix} ↑ 3[357],000`) })).toBeVisible()
        await expectLabelsClear()
        await arrows.nth(index).blur()
      }
      await arrows.nth(2).hover()
      await expect(labels.filter({ hasText: /^CHARL/ })).toBeVisible()
      await page.mouse.move(0, 0)
      await expectNoHorizontalScroll(page)
    }
  } finally {
    await cleanup()
  }
})
