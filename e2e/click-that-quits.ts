import type { ElectronApplication, Locator } from '@playwright/test'

/**
 * Presses a button that quits the app (Restart now, which only quits in a test) and waits for it to be gone. The quit can close the
 * window before Playwright hears that the click is done, which it reports as a failed click.
 *
 * @param app The running app.
 * @param button The button.
 */
export async function clickThatQuits(app: ElectronApplication, button: Locator): Promise<void> {
  const closed = app.waitForEvent('close')
  await button.click().catch((error: unknown) => {
    if (!String(error).includes('has been closed')) throw error
  })
  await closed
}
