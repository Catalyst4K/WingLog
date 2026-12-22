/** Lets a Playwright run on a computer that cannot host the sim (a Mac, CI's Linux) act as the sim PC. */
import { app } from 'electron'
import { canHostSim } from './platform/platform'

/**
 * @returns Whether this computer can be the sim PC: Windows, or an unpackaged test launch with its own profile that asks to be one. An
 *   installed app ignores the request.
 */
export function canHostApp(): boolean {
  return (
    canHostSim() ||
    (!app.isPackaged && app.commandLine.hasSwitch('user-data-dir') && process.env.WINGLOG_E2E_SIM_PC === '1')
  )
}
