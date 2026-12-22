/**
 * Tells a twin's link to the sim PC when this computer sleeps and wakes (winglog-backend's docs/plans/v2-polish.md, step 6): without
 * it, all the link sees is silence, and it only reconnects once it has heard nothing for a while.
 */

/** The part of Electron's `powerMonitor` this needs. */
export interface PowerEvents {
  on(event: 'suspend' | 'resume' | 'unlock-screen', listener: () => void): unknown
}

/**
 * @param power Electron's `powerMonitor`, usable once the app is ready.
 * @param link The link to the sim PC.
 */
export function followPower(power: PowerEvents, link: { sleep: () => void; wake: () => void }): void {
  power.on('suspend', () => link.sleep())
  power.on('resume', () => link.wake())
  power.on('unlock-screen', () => link.wake())
}
