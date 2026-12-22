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
    await sheet.getByLabel('From', { exact: true }).fill('EGLL')
    await sheet.getByLabel('To', { exact: true }).fill('EGCC')
    await sheet.getByLabel('Flight number').fill('02')
    await sheet.getByLabel('Date').fill('2031-04-05')
    await sheet.getByLabel('Out (UTC)').fill('0730')
    await sheet.getByRole('button', { name: 'Add to schedule' }).click()
    await expect(page.getByText('07:30', { exact: true })).toBeVisible()

    // Fly now waits for the row to be pointed at in a wide window, and is always there in a narrow one.
    const flyNow = page.getByRole('button', { name: 'Fly now' })
    const shownAs = () => flyNow.evaluate((button) => getComputedStyle(button.parentElement!).opacity)
    const setWidth = (width: number) =>
      app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 822), width)
    await setWidth(1280)
    await page.getByRole('tab', { name: 'Schedule' }).hover()
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const touch = await page.evaluate(() => matchMedia('(any-pointer: coarse)').matches)
    if (!touch) await expect.poll(shownAs).toBe('0')
    await page.getByText('07:30', { exact: true }).hover()
    await expect.poll(shownAs).toBe('1')
    await setWidth(760)
    await page.getByRole('tab', { name: 'Schedule' }).hover()
    await expect.poll(shownAs).toBe('1')
    // On one line with the time, inside the list.
    const time = (await page.getByText('07:30', { exact: true }).boundingBox())!
    const button = (await flyNow.boundingBox())!
    expect(Math.abs(time.y + time.height / 2 - (button.y + button.height / 2))).toBeLessThan(6)
    const column = (await page.getByTestId('list-column').boundingBox())!
    expect(button.x + button.width).toBeLessThan(column.x + column.width)
    await setWidth(1280)

    // The row's menu is as wide as its longest action.
    await page.getByRole('button', { name: 'Scheduled flight actions' }).click()
    const remove = page.getByRole('button', { name: 'Delete', exact: true })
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
    await page.getByRole('alertdialog').getByRole('button', { name: 'Replace plan' }).click()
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

test('tabbing to Show on globe never covers either airport code', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    await page.evaluate(async () => {
      const aircraft = await window.winglog.aircraftCreate({ registration: 'G-TAB', icaoType: 'A320' })
      await window.winglog.scheduleSave({
        aircraftId: aircraft.id,
        depIcao: 'EGLL',
        arrIcao: 'VHHH',
        flightNumber: '31',
        scheduledOutUtc: '2031-04-05T07:30:00.000Z'
      })
    })
    await page.reload()
    await page.getByRole('tab', { name: 'Schedule' }).click()
    const globeButton = page.getByRole('button', { name: 'Show on globe' })
    const add = page.getByRole('button', { name: 'Add a flight' })
    const touch = await page.evaluate(() => matchMedia('(any-pointer: coarse)').matches)

    for (const width of [960, 1080, 1081, 1280]) {
      await app.evaluate(
        ({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 773),
        width
      )
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      await page.mouse.move(0, 0)
      await add.focus()
      await page.keyboard.press('Tab')
      await expect(globeButton).toBeFocused()
      // The route's own text, not its cell, which keeps room for the button. The ring is 2px outside the button.
      const overlap = await globeButton.evaluate((button) => {
        const range = document.createRange()
        const cell = button.parentElement!
        range.setStart(cell, 0)
        range.setEndBefore(button)
        const text = range.getBoundingClientRect()
        const box = button.getBoundingClientRect()
        return { textRight: text.right, ringLeft: box.left - 2, opacity: getComputedStyle(button).opacity }
      })
      expect(overlap.opacity, `opacity at ${width}`).toBe('1')
      expect(overlap.ringLeft, `focus ring at ${width}`).toBeGreaterThanOrEqual(overlap.textRight)
      await page.keyboard.press('Tab')
      await expect(globeButton).not.toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(globeButton).toBeFocused()

      // Focus doesn't move the next column.
      const column = page.getByText('G-TAB', { exact: true })
      const focused = (await column.boundingBox())!.x
      await globeButton.blur()
      if (!touch) expect((await column.boundingBox())!.x, `next column at ${width}`).toBe(focused)
    }

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(960, 773))
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(960)
    await globeButton.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-scheduled]')).toHaveAttribute('data-pinned', 'true')
    await expect(page.getByRole('img', { name: /Schedule/ })).toBeInViewport()
  } finally {
    await cleanup()
  }
})
