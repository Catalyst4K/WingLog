/** How finished flights are written on this computer: the settings the renderer reads and saves for it. */
import { ipcRenderer } from 'electron'
import { IpcChannels, type WingLogApi } from '@shared/ipc'

const displayApi: Pick<
  WingLogApi,
  | 'settingsGetLandingDistanceUnit'
  | 'settingsSetLandingDistanceUnit'
  | 'settingsGetFlightTimes'
  | 'settingsSetFlightTimes'
> = {
  /** Read the runway distance unit.
   * @returns The unit.
   */
  settingsGetLandingDistanceUnit: () => ipcRenderer.invoke(IpcChannels.settingsGetLandingDistanceUnit),
  /** Save the runway distance unit.
   * @param unit The unit.
   * @returns Completion of the save.
   */
  settingsSetLandingDistanceUnit: (unit) =>
    ipcRenderer.invoke(IpcChannels.settingsSetLandingDistanceUnit, unit),
  /** Read whether finished flights are written in UTC or local time.
   * @returns The choice.
   */
  settingsGetFlightTimes: () => ipcRenderer.invoke(IpcChannels.settingsGetFlightTimes),
  /** Save that choice.
   * @param times UTC or local.
   * @returns Completion of the save.
   */
  settingsSetFlightTimes: (times) => ipcRenderer.invoke(IpcChannels.settingsSetFlightTimes, times)
}

export { displayApi }
