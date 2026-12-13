/**
 * Which computer needs updating, for each twin that is on another sync version or on a build from before its token travelled in the upgrade
 * request (winglog-backend's docs/plans/pre-release-cleanup.md, step 2). Kept in memory and shown on the twin's row of the device list; it is
 * cleared when the twin next connects at the same version.
 */
export class TwinUpdateNotes {
  private readonly notes = new Map<number, 'device' | 'sim-pc'>()

  /** @returns The twins that need updating ('device') or whose sim PC side does ('sim-pc'), by device id. */
  get all(): ReadonlyMap<number, 'device' | 'sim-pc'> {
    return this.notes
  }

  /**
   * A twin said hello on a socket with no token in its upgrade request: it is on a build from before that, and needs updating.
   *
   * @param deviceId The twin.
   */
  noteOlderBuild(deviceId: number): void {
    this.notes.set(deviceId, 'device')
  }

  /**
   * Notes which computer needs updating when a twin's sync version is not this one's, and forgets it when it is. A version that is not a whole
   * number, or none, changes nothing.
   *
   * @param deviceId The twin.
   * @param twinVersion What its hello said.
   * @param ownVersion This computer's sync version, or undefined where none is compared.
   */
  noteVersion(deviceId: number, twinVersion: unknown, ownVersion: number | undefined): void {
    if (ownVersion === undefined || typeof twinVersion !== 'number' || !Number.isSafeInteger(twinVersion))
      return
    if (twinVersion === ownVersion) this.notes.delete(deviceId)
    else this.notes.set(deviceId, twinVersion < ownVersion ? 'device' : 'sim-pc')
  }
}
