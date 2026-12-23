/** The one way an end-to-end test resizes the app's window: eslint refuses setContentSize anywhere else under e2e/. */

import type { ElectronApplication } from '@playwright/test'

/**
 * Resizes the main window and waits for the page to have the new width. The resize lands after the call returns, later on Linux, and a
 * layout read before then is the old width's, while anything visible at both widths passes meanwhile. Only the width is waited for: a
 * screen shorter than the height asked for caps the height, so a test about height polls innerHeight itself.
 *
 * @param app The launched app.
 * @param width The content width asked for, in pixels.
 * @param height The content height asked for, in pixels.
 */
export async function resizeWindow(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size.width, size.height),
    { width, height }
  )
  const page = await app.firstWindow()
  // A pixel either way for a scaled display.
  // Asked on a timer: by default it asks each frame, and a hidden window draws none.
  await page.waitForFunction((asked) => Math.abs(window.innerWidth - asked) <= 1, width, { polling: 50 })
  // Then two frames, for a layout that follows in script. A hidden window draws none, so not for ever.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        setTimeout(resolve, 250)
      })
  )
}
