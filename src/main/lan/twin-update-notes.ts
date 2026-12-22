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
   * Notes which computer needs updating when a twin's sync protocol or database is not this one's, and forgets it when both are. A protocol
   * that is not a whole number, or none, changes nothing; a database version that was not said is not compared.
   *
   * @param deviceId The twin.
   * @param said What its hello said.
   * @param said.syncVersion Its sync protocol version.
   * @param said.syncSchema The newest migration its database has applied.
   * @param own This computer's versions, with the protocol undefined where none is compared.
   * @param own.syncVersion This computer's sync protocol version.
   * @param own.syncSchema The newest migration this computer's database has applied.
   */
  noteVersion(
    deviceId: number,
    said: { syncVersion?: unknown; syncSchema?: unknown },
    own: { syncVersion?: number; syncSchema?: number }
  ): void {
    const { syncVersion, syncSchema } = said
    if (own.syncVersion === undefined || !isWholeNumber(syncVersion)) return
    let [theirs, ours] = [syncVersion, own.syncVersion]
    if (theirs === ours && own.syncSchema !== undefined && isWholeNumber(syncSchema)) {
      ;[theirs, ours] = [syncSchema, own.syncSchema]
    }
    if (theirs === ours) this.notes.delete(deviceId)
    else this.notes.set(deviceId, theirs < ours ? 'device' : 'sim-pc')
  }
}

/**
 * @param value Something a twin said.
 * @returns True when it is a whole number.
 */
function isWholeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}
