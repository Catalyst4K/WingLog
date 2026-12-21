/** The desktop Background setting applied to Track's rendered MapLibre canvas. */

import { expect, test, type Page } from '@playwright/test'
import { launchApp } from './launch-app'

/**
 * @param page WingLog's desktop window.
 * @returns The rendered RGB colour in the middle of Track's canvas.
 */
async function mapColour(page: Page): Promise<number[]> {
  const map = page.locator('.maplibregl-canvas')
  const box = await map.boundingBox()
  if (!box) throw new Error('Track map has no canvas')
  const sample = await page.screenshot({
    clip: {
      x: Math.floor(box.x + box.width / 2),
      y: Math.floor(box.y + box.height / 2),
      width: 1,
      height: 1
    },
    scale: 'css'
  })
  return page.evaluate(
    async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
      const canvas = new OffscreenCanvas(1, 1)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Cannot read the screenshot pixel')
      context.drawImage(image, 0, 0)
      return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3))
    },
    [...sample]
  )
}

/**
 * @param page WingLog's desktop window.
 * @param rgb The expected colour, allowing two channel levels for OS compositor rounding.
 */
async function expectMapColour(page: Page, rgb: readonly number[]): Promise<void> {
  await expect
    .poll(async () => Math.max(...(await mapColour(page)).map((channel, i) => Math.abs(channel - rgb[i]))))
    .toBeLessThanOrEqual(2)
}

test('Track follows the desktop clock in Time of day and restores its original colour in Plain', async () => {
  const { window: page, cleanup } = await launchApp()
  try {
    // A minimal hosted-style response keeps the WebGL assertion independent of tile servers.
    await page.route('https://tiles.openfreemap.org/styles/*', (route) =>
      route.fulfill({
        json: {
          version: 8,
          sources: {},
          layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#ffffff' } }]
        }
      })
    )
    const settings = page.getByRole('tab', { name: 'Settings' })
    const track = page.getByRole('tab', { name: 'Track' })
    const background = page.getByRole('group', { name: 'Background' })
    await settings.click()
    await page.getByRole('button', { name: 'Light', exact: true }).click()
    await background.getByRole('button', { name: 'Plain', exact: true }).click()
    await page.clock.install({ time: new Date(2026, 11, 20, 6) })
    await background.getByRole('button', { name: 'Time of day', exact: true }).click()
    await track.click()
    await expect(page.locator('.maplibregl-canvas')).toBeVisible()
    await expectMapColour(page, [244, 236, 230]) // Light dawn
    await page.clock.fastForward(13 * 60 * 60_000)
    await expectMapColour(page, [244, 231, 222]) // Light dusk

    await settings.click()
    await background.getByRole('button', { name: 'Plain', exact: true }).click()
    await page.getByRole('button', { name: 'Dark', exact: true }).click()
    await track.click()
    await expect(page.locator('.maplibregl-canvas')).toBeVisible()
    await expectMapColour(page, [30, 30, 27]) // Original dark basemap
  } finally {
    await cleanup()
  }
})
