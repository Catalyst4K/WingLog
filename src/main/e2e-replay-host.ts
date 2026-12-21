/** Opt-in host capability for an isolated Playwright replay on macOS. */
import { app } from 'electron'
import { canHostSim } from './platform/platform'

/** @returns Whether the app can host the native simulator or this test launch's replay. */
export function canHostApp(): boolean {
  return (
    canHostSim() ||
    (__WINGLOG_E2E_REPLAY_HOST__ &&
      !app.isPackaged &&
      app.commandLine.hasSwitch('user-data-dir') &&
      !!process.env.WINGLOG_E2E_FIXTURE &&
      process.env.WINGLOG_E2E_LAN_ADDRESS === '127.0.0.1')
  )
}
