import { test, expect, type Page } from '@playwright/test'
import { launchApp } from './launch-app'
import { resizeWindow } from './resize-window'

/**
 * The system's own minimise, maximise and close buttons sit in WingLog's header (plans/window-buttons.md). They are drawn over the page and
 * take every click there, so nothing of the page's may be under them. A click sent by Playwright skips the system's own handling of a region
 * that moves the window, so `app-region` is read from the styles instead of trusting a click that works.
 */

/** Linux keeps the standard frame, so there are no buttons over the page there. */
const HAS_BUTTONS = process.platform !== 'linux'

/** A part of the page, in CSS pixels. */
interface Area {
  name: string
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * What matches a selector and touches the window's buttons.
 *
 * @param page The window.
 * @param selector What to look at.
 * @returns The names of the parts under the buttons.
 */
async function underTheButtons(page: Page, selector: string): Promise<string[]> {
  const { free, parts } = await page.evaluate((query) => {
    const overlay = (
      navigator as unknown as { windowControlsOverlay: { getTitlebarAreaRect: () => DOMRect } }
    ).windowControlsOverlay
    const { left, right, bottom } = overlay.getTitlebarAreaRect()
    return {
      free: { left, right, bottom },
      parts: [...document.querySelectorAll(query)].map((part): Area => {
        const box = part.getBoundingClientRect()
        const name = part.getAttribute('title') ?? part.textContent?.trim() ?? ''
        return { name, left: box.left, top: box.top, right: box.right, bottom: box.bottom }
      })
    }
  }, selector)
  expect(free.bottom, 'the system says how high its buttons are').toBeGreaterThan(0)
  expect(parts.length, `${selector} finds something`).toBeGreaterThan(0)
  return parts
    .filter((part) => part.right > part.left)
    .filter((part) => part.top < free.bottom && (part.left < free.left || part.right > free.right))
    .map((part) => part.name)
}

test('the header clears the window’s buttons at every width, and has a second row only when it needs one', async () => {
  test.skip(!HAS_BUTTONS, 'Linux keeps the standard frame')
  const { app, window: page, cleanup } = await launchApp()
  try {
    for (const [width, rows] of [
      [1300, '1'],
      [1100, '1'],
      [600, '2'],
      [360, '2'],
      [1100, '1']
    ] as const) {
      await resizeWindow(app, width, 720)
      await expect(page.locator('header')).toHaveAttribute('data-rows', rows)
      await expect(page.locator('header [data-slot=winglog-mark]')).toBeInViewport({ ratio: 1 })
      expect(await underTheButtons(page, 'header :is(button, [title], img)'), `at ${width} px`).toEqual([])
    }
  } finally {
    await cleanup()
  }
})

test('the header moves the window, and its tabs, lights and any dialog do not', async () => {
  const { app, window: page, cleanup } = await launchApp({ keepSetup: true })
  try {
    // Narrow, with the add-on tabs on, so that More is there too.
    await page.evaluate(() => window.winglog.settingsSetBeyondAtc({ enabled: true, host: '127.0.0.1' }))
    await page.reload()
    await resizeWindow(app, 780, 720)
    await expect(page.getByRole('button', { name: 'More', includeHidden: true })).toBeAttached()
    const region = (selector: string): Promise<string[]> =>
      page
        .locator(selector)
        .evaluateAll((parts) => [
          ...new Set(parts.map((part) => getComputedStyle(part).getPropertyValue('app-region')))
        ])
    await expect(page.getByRole('dialog', { name: 'Welcome to WingLog' })).toBeVisible()
    expect(await region('header')).toEqual(['drag'])
    expect(await region('header :is(button, [title])')).toEqual(['no-drag'])
    expect(await region('[role="dialog"]')).toEqual(['no-drag'])
  } finally {
    await cleanup()
  }
})

test('a dialog in a small window keeps below the window’s buttons and inside the window', async () => {
  test.skip(!HAS_BUTTONS, 'Linux keeps the standard frame')
  const { app, window: page, cleanup } = await launchApp({ keepSetup: true })
  try {
    const dialog = page.getByRole('dialog', { name: 'Welcome to WingLog' })
    await expect(dialog).toBeVisible()
    await resizeWindow(app, 420, 400)
    expect(await underTheButtons(page, '[role="dialog"] button')).toEqual([])
    // Measured once it is still: for a moment after the resize it is taller and higher up than where it settles.
    let box = (await dialog.boundingBox())!
    await expect
      .poll(
        async () => {
          const before = box
          box = (await dialog.boundingBox())!
          return box.y === before.y && box.height === before.height
        },
        { intervals: [150] }
      )
      .toBe(true)
    expect(box.y).toBeGreaterThanOrEqual(56)
    expect(box.y + box.height).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight))
  } finally {
    await cleanup()
  }
})

test('an editor that fills a small window starts below the window’s buttons', async () => {
  test.skip(!HAS_BUTTONS, 'Linux keeps the standard frame')
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.getByRole('tab', { name: 'Fleet' }).click()
    await page.getByRole('button', { name: /New airline/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await resizeWindow(app, 420, 600)
    // Polled: it grows into place as it opens.
    await expect
      .poll(async () => {
        const box = (await page.getByRole('dialog').boundingBox())!
        return [box.y, box.y + box.height]
      })
      .toEqual([56, await page.evaluate(() => window.innerHeight)])
    expect(await underTheButtons(page, '[role="dialog"] button')).toEqual([])
  } finally {
    await cleanup()
  }
})

test('a list that opens upwards stops below the window’s buttons', async () => {
  test.skip(!HAS_BUTTONS, 'Linux keeps the standard frame')
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.getByRole('tab', { name: 'Settings' }).click()
    await resizeWindow(app, 1100, 420)
    const language = page.getByRole('combobox', { name: /language/i }).first()
    await language.evaluate((node) => node.scrollIntoView({ block: 'end' }))
    await language.click()
    const list = page.locator('[data-slot="select-content"]')
    await expect(list).toHaveAttribute('data-side', 'top')
    await expect.poll(async () => (await list.boundingBox())!.y).toBeGreaterThanOrEqual(56)
  } finally {
    await cleanup()
  }
})

test('macOS’s three buttons get a grey disc behind them on a light header, and nothing else does', async () => {
  const { window: page, cleanup } = await launchApp()
  try {
    const discs = (): Promise<{ width: string; colour: string }> =>
      page
        .locator('header')
        .first()
        .evaluate((header) => ({
          width: getComputedStyle(header, '::before').width,
          colour: getComputedStyle(header).getPropertyValue('--button-disc')
        }))
    // An older macOS places its buttons elsewhere, and gets none.
    expect(['0px', ...(process.platform === 'darwin' ? ['78px'] : [])]).toContain((await discs()).width)
    expect((await discs()).colour).not.toBe('transparent')
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    expect((await discs()).colour).toBe('transparent')
  } finally {
    await cleanup()
  }
})
