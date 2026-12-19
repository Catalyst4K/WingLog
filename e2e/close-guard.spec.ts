import { test, expect } from '@playwright/test'
import { freePort } from './lan-device'
import { launchApp } from './launch-app'

/**
 * Ending the app while a flight is in progress asks first (src/main/window/CloseGuard.ts, winglog-backend's
 * docs/plans/tray.md). A flight counts from the moment Dispatch's "Fly" loads it, before the sim connects and tracking
 * starts, so this plans a flight with no sim at all. Answering "keep open" leaves the window up; answering close ends the app. The question is
 * asked in the app window itself.
 */
test('ending the app with a flight loaded asks first, and closes only on yes', async () => {
  const {
    app,
    window: page,
    cleanup
  } = await launchApp({
    // Turns the guard on: launchApp switches it off for every other test.
    env: { WINGLOG_E2E_NO_CLOSE_PROMPT: '' }
  })
  const isVisible = (): Promise<boolean> =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
  const dialog = page.getByRole('alertdialog', { name: 'Close WingLog?' })
  const tryClose = async (): Promise<void> => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    if (process.platform === 'darwin') {
      // Closing a Mac window keeps the flight alive. Only quitting ends the app.
      // Exercise this again after Keep open to check that cancelling quit resets it.
      await expect.poll(isVisible).toBe(false)
      await expect(dialog).toBeHidden()
      await app.evaluate(({ app: electronApp }) => electronApp.quit())
    }
  }
  try {
    // A planned flight, as Dispatch's Fly leaves it: no sim connected, nothing tracked yet.
    await page.evaluate(async () => {
      const aircraft = await window.winglog.aircraftCreate({ registration: 'G-GUARD', icaoType: 'C172' })
      await window.winglog.flightCreate({ aircraftId: aircraft.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
    })

    // The question is a dialog inside the app, not an operating-system message box.
    await tryClose()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Keep open' }).click()
    await expect(dialog).toBeHidden()
    expect(await isVisible()).toBe(true)

    // Closing again asks again; this time the pilot closes, which ends the app.
    await tryClose()
    await expect(dialog).toBeVisible()
    const exited = app.waitForEvent('close')
    // The page goes away mid-click, so the click itself reports a closed page; the app exiting is the result.
    await dialog
      .getByRole('button', { name: 'Close WingLog' })
      .click()
      .catch(() => undefined)
    await exited
  } finally {
    await cleanup()
  }
})

/**
 * A quit that goes through `app.quit()` (what tray Quit, an update install and the Mac's Cmd+Q call) asks the same question, and answering
 * Keep open must leave WingLog working (winglog-backend's docs/plans/cancelled-quit.md). The quit steps run on `will-quit`, which a cancelled
 * quit never reaches. The proof that a service is still running is the second screen: its server is switched on, and the page it serves
 * still answers after Keep open (it would be stopped by the "second screen stop" quit step). Close WingLog then ends the app.
 */
test('a quit from app.quit() that is answered Keep open leaves the services running', async () => {
  const port = await freePort()
  const {
    app,
    window: page,
    cleanup
  } = await launchApp({ env: { WINGLOG_E2E_NO_CLOSE_PROMPT: '', WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' } })
  const tryQuit = (): Promise<void> => app.evaluate(({ app: electronApp }) => electronApp.quit())
  const servesPage = async (): Promise<boolean> => {
    try {
      return (await fetch(`http://127.0.0.1:${port}/`)).status === 200
    } catch {
      return false
    }
  }
  try {
    await page.evaluate(async (lanPort) => {
      await window.winglog.lanSetSettings({ enabled: true, port: lanPort })
      const aircraft = await window.winglog.aircraftCreate({ registration: 'G-QUIT', icaoType: 'C172' })
      await window.winglog.flightCreate({ aircraftId: aircraft.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
    }, port)
    await expect.poll(servesPage).toBe(true)

    await tryQuit()
    const dialog = page.getByRole('alertdialog', { name: 'Close WingLog?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Keep open' }).click()
    await expect(dialog).toBeHidden()

    // Still running: the quit that was cancelled stopped nothing.
    expect(await servesPage()).toBe(true)

    // Quitting again and answering Close WingLog ends the app.
    await tryQuit()
    await expect(dialog).toBeVisible()
    const exited = app.waitForEvent('close')
    await dialog
      .getByRole('button', { name: 'Close WingLog' })
      .click()
      .catch(() => undefined)
    await exited
  } finally {
    await cleanup()
  }
})
