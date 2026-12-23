import { expect, test } from '@playwright/test'
import { launchApp } from './launch-app'
import { resizeWindow } from './resize-window'

/**
 * A list's table sits in a box that scrolls sideways, inside the column that scrolls down. The sideways box could also be scrolled down,
 * by a fraction of a pixel of rounding, so the first wheel or two-finger gesture over a row moved it instead of the list.
 */
test('the first scroll over a list row scrolls the list, not the table inside it', async () => {
  const { app, window, cleanup } = await launchApp()
  try {
    await window.evaluate(async () => {
      for (let i = 10; i < 50; i++) {
        await globalThis.window.winglog.aircraftCreate({
          registration: `G-SCR${i}`,
          icaoType: 'A320',
          currentIcao: 'EGLL'
        })
      }
    })
    await resizeWindow(app, 1280, 800)
    await window.getByRole('tab', { name: 'Fleet' }).click()

    const list = window.getByTestId('list-column-body')
    await list.locator('tbody tr').nth(2).hover()
    await window.mouse.wheel(0, 400)

    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
    const table = list.locator('[data-slot="table-container"]')
    expect(await table.evaluate((el) => el.scrollTop)).toBe(0)
    // Whether the rounding leaves anything to scroll depends on the display's scale, so also hold the setting that stops it.
    expect(await table.evaluate((el) => getComputedStyle(el).overflowY)).toBe('hidden')
  } finally {
    await cleanup()
  }
})
