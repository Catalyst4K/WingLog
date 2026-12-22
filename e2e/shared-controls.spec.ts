import { expect, test } from '@playwright/test'
import { launchApp } from './launch-app'

test('Fleet keeps a long SimBrief profile readable and gives the aircraft form room', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.evaluate(() =>
      window.winglog.aircraftCreate({
        registration: 'G-CTRL',
        icaoType: 'B77W',
        simbriefAirframeId: 'round5-profile-fixture',
        simbriefAirframeRegistration: 'G-CTRL',
        simbriefAirframeEngines: 'General Electric GE90-115B Long Range Configuration'
      })
    )
    await page.getByRole('tab', { name: 'Fleet', exact: true }).click()
    await page.getByRole('row', { name: /G-CTRL/ }).click()
    const link = page.getByRole('button', { name: 'Open in SimBrief' })
    const description = page.getByText(/General Electric GE90-115B/)
    const card = page.getByRole('region', { name: 'G-CTRL' })
    for (const width of [1280, 840, 760]) {
      await app.evaluate(
        ({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setContentSize(width, 822),
        width
      )
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      await expect
        .poll(async () => {
          const [action, text, panel] = await Promise.all([
            link.boundingBox(),
            description.boundingBox(),
            card.boundingBox()
          ])
          if (!action || !text || !panel) return false
          return (
            action.height >= 36 &&
            action.x + action.width < panel.x + panel.width &&
            (text.x + text.width <= action.x || text.y + text.height <= action.y)
          )
        })
        .toBe(true)
    }
    await page.getByRole('button', { name: 'Back to fleet' }).click()
    await page.getByRole('button', { name: 'New aircraft' }).click()
    const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'New aircraft' }) })
    await expect(form).toBeVisible()
    const bounds = (await form.boundingBox())!
    expect(bounds.width).toBe(640)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(760)
  } finally {
    await cleanup()
  }
})

test('Layers switches share their right edge and retain focus while toggling', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.getByRole('tab', { name: 'Track' }).click()
    for (const width of [1280, 760]) {
      await app.evaluate(
        ({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setContentSize(width, 822),
        width
      )
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      await page.getByRole('button', { name: 'Layers', exact: true }).click()
      const vfr = page.getByRole('switch', { name: 'VFR overlay' })
      const taxi = page.getByRole('switch', { name: 'Taxi chart' })
      await expect(vfr).toBeVisible()
      await expect(taxi).toBeVisible()
      // Polled: the panel scales as it opens, so two boxes read while it does can differ by a fraction of a pixel.
      await expect
        .poll(async () => {
          const [a, b] = await Promise.all([vfr.boundingBox(), taxi.boundingBox()])
          return Math.abs(a!.x + a!.width - (b!.x + b!.width))
        })
        .toBeLessThan(0.005)
      const was = await vfr.getAttribute('aria-checked')
      await vfr.focus()
      await vfr.press('Space')
      await expect(vfr).toHaveAttribute('aria-checked', was === 'true' ? 'false' : 'true')
      await expect(vfr).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(vfr).toHaveCount(0)
    }
  } finally {
    await cleanup()
  }
})
