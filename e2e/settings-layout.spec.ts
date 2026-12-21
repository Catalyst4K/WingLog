import { expect, test } from '@playwright/test'
import { launchApp } from './launch-app'

/**
 * Settings has one layout (winglog-backend's docs/plans/settings-layout.md): on every page the cards are one column of equal
 * width, with their left edges lined up. Also writes a screenshot of each category, light and dark, for a person to look at.
 */

const CATEGORIES = [
  'General',
  'Devices',
  'SimBrief and Navigraph',
  'GSX',
  'ATC',
  'Online network',
  'Navdata',
  'Import and export',
  'About and updates'
] as const

test('every Settings page is one column of equal-width cards', async () => {
  const { window: page, cleanup } = await launchApp({ env: { WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' } })
  try {
    await page.getByRole('tab', { name: 'Settings' }).click()
    for (const theme of ['Light', 'Dark'] as const) {
      await page.getByRole('tab', { name: 'General', exact: true }).click()
      await page.getByRole('button', { name: theme, exact: true }).click()
      for (const category of CATEGORIES) {
        await page.getByRole('tab', { name: category, exact: true }).click()
        const cards = page.locator('[role="tabpanel"]:visible [data-slot="card"]')
        await expect(cards.first()).toBeVisible()
        const boxes = await cards.evaluateAll((nodes) =>
          nodes.map((n) => {
            const r = n.getBoundingClientRect()
            return { left: Math.round(r.left), width: Math.round(r.width) }
          })
        )
        expect(boxes.length).toBeGreaterThan(0)
        for (const box of boxes) expect(box).toEqual(boxes[0])
        await page.screenshot({
          path: `release/sim/settings-layout/${category.replaceAll(' ', '-')}-${theme.toLowerCase()}.png`,
          animations: 'disabled'
        })
      }
    }
  } finally {
    await cleanup()
  }
})

test('the Settings rail stays pinned and can scroll on short windows', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 400))
    await expect.poll(() => page.evaluate(() => innerHeight)).toBe(400)
    await page.getByRole('tab', { name: 'Settings' }).click()
    const rail = page.locator('[data-slot="settings-category-rail"]')
    const content = page.locator('[data-slot="settings-scroll"]')
    const general = rail.getByRole('tab', { name: 'General' })
    await expect(general).toBeInViewport({ ratio: 1 })

    const initialTop = (await rail.boundingBox())!.y
    await content.evaluate((element) => {
      element.scrollTop = 250
    })
    await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBe(250)
    await expect.poll(async () => (await rail.boundingBox())!.y).toBe(initialTop)
    await expect(general).toBeInViewport({ ratio: 1 })

    const about = rail.getByRole('tab', { name: 'About and updates' })
    await expect(about).not.toBeInViewport({ ratio: 1 })
    const bounds = (await rail.boundingBox())!
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await page.mouse.wheel(0, 220)
    await expect.poll(() => rail.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    await expect(about).toBeInViewport({ ratio: 1 })
    await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBe(250)
    await about.click()
    await expect(page.getByRole('heading', { name: 'About and updates' })).toBeInViewport()
    await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBe(0)
  } finally {
    await cleanup()
  }
})

test('the narrow picker stays reachable, restores keyboard focus and resets content scroll', async () => {
  const { app, window: page, cleanup } = await launchApp({ env: { WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' } })
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(760, 470))
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(760)
    await page.getByRole('tab', { name: 'Settings' }).click()
    const picker = page.getByRole('combobox', { name: 'Settings page' })
    const content = page.locator('[data-slot="settings-scroll"]')
    await expect(picker).toHaveText('General')
    const initialTop = (await picker.boundingBox())!.y
    await content.evaluate((element) => {
      element.scrollTop = 200
    })
    await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBe(200)
    await expect.poll(async () => (await picker.boundingBox())!.y).toBe(initialTop)

    await picker.press('Enter')
    await expect(page.getByRole('option', { name: 'General' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    const devices = page.getByRole('option', { name: 'Devices' })
    await expect(devices).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(picker).toHaveText('Devices')
    await expect(picker).toBeFocused()
    await expect(page.getByRole('heading', { name: 'Devices' })).toBeInViewport({ ratio: 1 })
    await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBe(0)

    await picker.press('Enter')
    await page.keyboard.press('Escape')
    await expect(picker).toBeFocused()
    await expect(picker).toHaveText('Devices')
  } finally {
    await cleanup()
  }
})
