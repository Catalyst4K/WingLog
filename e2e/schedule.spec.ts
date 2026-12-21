import { test, expect } from '@playwright/test'
import { PLAN } from './offline-ofp'
import { launchApp } from './launch-app'

test('add a UTC departure and prefill Dispatch from Schedule', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.getByRole('tab', { name: 'Fleet' }).click()
    await page.getByRole('button', { name: 'New aircraft' }).click()
    await page.getByRole('textbox').first().fill('G-SCHED')
    await page.getByPlaceholder('e.g. A350, Boeing, B77W, or type an ICAO code').fill('A320')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('tab', { name: 'Schedule' }).click()
    await page.getByRole('button', { name: 'Add a flight' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByLabel('From (ICAO)', { exact: true }).fill('EGLL')
    await sheet.getByLabel('To (ICAO)', { exact: true }).fill('EGCC')
    await sheet.getByLabel('Flight number').fill('02')
    await sheet.getByLabel('Out (UTC)').fill('2031-04-05T07:30')
    await sheet.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('07:30', { exact: true })).toBeVisible()

    // The row's menu is as wide as its longest action.
    await page.getByRole('button', { name: 'Scheduled flight actions' }).click()
    const remove = page.getByRole('button', { name: 'Delete scheduled flight' })
    await expect(remove).toBeVisible()
    const fits = await remove.evaluate((button) => {
      const menu = button.parentElement!.getBoundingClientRect()
      const text = document.createRange()
      text.selectNodeContents(button)
      const { left, right } = text.getBoundingClientRect()
      return left >= menu.left && right <= menu.right
    })
    expect(fits).toBe(true)
    await page.keyboard.press('Escape')

    await app.evaluate(
      ({ ipcMain }, plan) => {
        ipcMain.removeHandler('dispatch:generation-available')
        ipcMain.handle('dispatch:generation-available', () => true)
        ipcMain.removeHandler('dispatch:generate-ofp')
        ipcMain.handle('dispatch:generate-ofp', () => plan)
      },
      {
        ...PLAN,
        aircraftRegistration: 'G-SCHED',
        arrIcao: 'EGCC',
        flightNumber: '02',
        matchedAircraftId: null
      }
    )
    await page.getByRole('button', { name: 'Fly now' }).click()
    await expect(page.getByRole('tab', { name: 'Dispatch' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('G-SCHED', { exact: false }).first()).toBeVisible()
    await page.getByRole('tab', { name: 'Schedule' }).click()
    await expect(page.getByRole('button', { name: 'Fly now' })).toBeVisible()

    await page.getByRole('button', { name: 'Fly now' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Fly now' }).click()
    await page.getByRole('button', { name: 'Generate…' }).click()
    await page.getByRole('button', { name: 'Fly', exact: true }).click()
    await page.getByRole('tab', { name: 'Schedule' }).click()
    await expect(page.getByText('In Dispatch', { exact: false })).toBeVisible()
    await page.getByRole('tab', { name: 'Track' }).click()
    await page.getByRole('button', { name: 'Cancel flight', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel flight', exact: true }).click()
    await page.getByRole('tab', { name: 'Schedule' }).click()
    await expect(page.getByRole('button', { name: 'Fly now' })).toBeVisible()
  } finally {
    await cleanup()
  }
})
