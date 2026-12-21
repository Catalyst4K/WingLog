import { expect, test } from '@playwright/test'
import { launchApp } from './launch-app'

test('Fleet totals clear the list or sit above its rows at 960 px', async () => {
  const { app, window, cleanup } = await launchApp()
  try {
    await window.evaluate(async () => {
      for (let index = 0; index < 16; index++) {
        await window.winglog.aircraftCreate({
          registration: `G-TEST${index}`,
          icaoType: 'B77W'
        })
      }
    })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(960, 822))
    await expect.poll(() => window.evaluate(() => innerWidth)).toBe(960)
    await window.getByRole('tab', { name: 'Fleet' }).click()

    const column = window.getByTestId('list-column')
    const body = window.getByTestId('list-column-body')
    const totals = window.getByTestId('list-count-card')
    await expect(column.getByRole('row')).toHaveCount(17)
    await expect(totals).toBeVisible()
    await expect(totals).toContainText('16')
    await expect
      .poll(async () => {
        const card = (await totals.boundingBox())!
        const list = (await column.boundingBox())!
        const rows = (await body.boundingBox())!
        return (
          card.x >= list.x + list.width + 16 ||
          (card.x >= list.x && card.x + card.width <= list.x + list.width && card.y + card.height <= rows.y)
        )
      })
      .toBe(true)
    await column.getByRole('button', { name: 'New aircraft' }).click({ trial: true })
  } finally {
    await cleanup()
  }
})
