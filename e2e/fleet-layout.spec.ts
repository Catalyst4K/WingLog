import { expect, test } from '@playwright/test'
import { launchApp } from './launch-app'

test('Fleet totals clear the list or sit above its rows from 760 to 1280 px', async () => {
  // Some forty window sizes in two languages: about 30 s on CI's software rendering.
  test.setTimeout(120_000)
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.evaluate(async () => {
      for (let index = 0; index < 16; index++) {
        await window.winglog.aircraftCreate({
          registration: `G-TEST${index}`,
          icaoType: 'B77W'
        })
      }
    })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(960, 822))
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(960)
    await page.getByRole('tab', { name: 'Fleet' }).click()

    const column = page.getByTestId('list-column')
    const body = page.getByTestId('list-column-body')
    const totals = page.getByTestId('list-count-card')
    const aircraftRows = column.getByRole('row').filter({ has: page.getByRole('cell') })
    await expect(aircraftRows).toHaveCount(7)
    await column.getByRole('button', { name: 'Show all 16' }).click()
    await expect(aircraftRows).toHaveCount(16)
    const lateRow = column.getByRole('row', { name: /G-TEST9/ })
    const listPage = page.getByTestId('list-page')
    await lateRow.scrollIntoViewIfNeeded()
    await expect.poll(() => listPage.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    const savedScrollTop = await listPage.evaluate((element) => element.scrollTop)
    await lateRow.click()
    await page.getByRole('button', { name: 'Back to fleet' }).click()
    await expect(aircraftRows).toHaveCount(16)
    await expect.poll(() => listPage.evaluate((element) => element.scrollTop)).toBe(savedScrollTop)
    await column.getByRole('button', { name: 'Collapse' }).click()
    await expect(aircraftRows).toHaveCount(7)
    await column.getByRole('button', { name: 'View globe' }).click()
    await expect(page.getByTestId('route-globe')).toBeInViewport()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(960, 640))
    await expect(aircraftRows).toHaveCount(4)
    const widths = [
      ...new Set([
        960,
        959,
        801,
        800,
        799,
        852,
        1079,
        1080,
        1081,
        ...Array.from({ length: 33 }, (_, i) => 760 + i * 16),
        1280
      ])
    ]
    for (const locale of ['en', 'de']) {
      if (locale === 'de') {
        await page.getByRole('tab', { name: 'Settings', exact: true }).click()
        await page.getByRole('combobox', { name: 'App language', exact: true }).click()
        await page.getByRole('option', { name: 'Deutsch', exact: true }).click()
        await page.getByRole('tab', { name: 'Flotte', exact: true }).click()
      }
      const newAircraft = column.getByRole('button', {
        name: locale === 'de' ? 'Neues Flugzeug' : 'New aircraft'
      })
      for (const width of widths) {
        await app.evaluate(
          ({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setContentSize(width, 822),
          width
        )
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
        await expect(totals).toBeVisible()
        await expect(totals).toContainText('16')
        await expect
          .poll(
            async () => {
              const [card, list, rows] = await Promise.all([
                totals.boundingBox(),
                column.boundingBox(),
                body.boundingBox()
              ])
              if (!card || !list || !rows) return false
              return (
                card.x >= list.x + list.width + 16 ||
                (card.x >= list.x &&
                  card.x + card.width <= list.x + list.width &&
                  card.y + card.height <= rows.y)
              )
            },
            { message: `Fleet totals at ${width} px in ${locale}` }
          )
          .toBe(true)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        if (width === 800) {
          const header = page.locator('header:has([role="tablist"])')
          const navFits = await header.evaluate((element) => {
            const bounds = element.getBoundingClientRect()
            const tabs = Array.from(element.querySelectorAll('[role="tab"]'))
            const rectangles = tabs.map((tab) => tab.getBoundingClientRect())
            return rectangles.every((rect) => rect.y === rectangles[0]?.y && rect.right <= bounds.right)
          })
          expect(navFits).toBe(true)
        }
        if ([760, 800, 960, 1280].includes(width)) await newAircraft.click({ trial: true })
      }
    }
  } finally {
    await cleanup()
  }
})

test('the globe reaches the page’s edges on a very wide window, with the list and totals kept together', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.evaluate(() => window.winglog.aircraftCreate({ registration: 'G-WIDE', icaoType: 'B77W' }))
    await page.getByRole('tab', { name: 'Fleet' }).click()
    for (const width of [1600, 1920, 2200]) {
      await app.evaluate(
        ({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setContentSize(width, 822),
        width
      )
      const side = Math.max(0, (width - 1600) / 2) + 16
      await expect
        .poll(async () => {
          const [globe, list, totals] = await Promise.all([
            page.getByTestId('route-globe').boundingBox(),
            page.getByTestId('list-column').boundingBox(),
            page.getByTestId('list-count-card').boundingBox()
          ])
          if (!globe || !list || !totals) return null
          return [globe.x, globe.x + globe.width, list.x, totals.x + totals.width].map(Math.round)
        })
        .toEqual([0, width, side, width - side])
    }
  } finally {
    await cleanup()
  }
})
