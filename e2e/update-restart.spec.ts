/**
 * An update's restart on a Mac (DevVault Projects/WingLog/plans/mac-auto-update.md). Closing the window there only hides it, unless a quit
 * has been asked for, and an update closes the windows before `before-quit`: it says so with `before-quit-for-update` instead. This sends
 * that event in the built app, so no real update is needed.
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'

test("on a Mac, the window closes rather than hides once an update's restart is on its way", async () => {
  test.skip(process.platform !== 'darwin', 'Only a Mac keeps the window when it is closed.')
  const { app, cleanup } = await launchApp()
  const windows = (): Promise<number> =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
  try {
    await app.evaluate(({ autoUpdater, BrowserWindow }) => {
      autoUpdater.emit('before-quit-for-update')
      BrowserWindow.getAllWindows()[0].close()
    })
    await expect.poll(windows).toBe(0)
  } finally {
    await cleanup()
  }
})
