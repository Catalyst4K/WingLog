import { existsSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { launchApp } from './launch-app'

test('cleanup stops a test app that refuses to quit and removes its isolated profile', async () => {
  const { app, cleanup } = await launchApp({ env: { WINGLOG_E2E_WINDOW: 'hidden' } })
  const child = app.process()
  const exited = (): boolean => child.exitCode !== null || child.signalCode !== null
  try {
    const profile = await app.evaluate(({ app: electronApp }) => {
      // A blocked shutdown without opening a real confirmation dialog on the desktop.
      electronApp.on('before-quit', (event) => event.preventDefault())
      // A helper that stays after the main process, as Electron's own do for a moment: in the app's process group, holding no pipe.
      if (process.platform !== 'win32') {
        process.getBuiltinModule('node:child_process').spawn('sleep', ['60'], { stdio: 'ignore' }).unref()
      }
      return electronApp.getPath('userData')
    })
    expect(existsSync(profile)).toBe(true)
    await cleanup()
    expect(exited()).toBe(true)
    // Nothing of the app is left to write into the profile: its helper processes go too. Signal 0 to the group only asks.
    if (process.platform !== 'win32') expect(() => process.kill(-child.pid!, 0)).toThrow()
    expect(existsSync(profile)).toBe(false)
  } finally {
    // A regression in cleanup must not strand the test process itself.
    if (!exited()) child.kill('SIGKILL')
  }
})
