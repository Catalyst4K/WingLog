/**
 * What a client does with the buttons that change a flight: Fly, Start, Finish and Cancel are sent to the sim PC, which is where the sim is
 * (winglog-backend's docs/plans/multi-device.md, Part 3). The flight itself is planned here, in this computer's database; it is brought
 * level with the sim PC first so the sim PC has it, and named to it by uuid. A refusal comes back as an error the screen shows.
 */

import { randomUUID } from 'node:crypto'
import type { FreeFlightFields } from '@shared/free-flight-fields'
import { getAircraftUuidById } from '../db/aircraft-repo'
import { getFlightIdByUuid, getFlightUuidById } from '../db/flight-repo'
import type { WingLogDb } from '../db/client'
import { t } from '../i18n'
import { MAX_UUID_CHARS } from '../lan/twin-flight'
import { logger } from '../logging/logger'

/** Asks the sim PC a lookup (`HostLink.query`). */
type Ask = (name: string, ...args: unknown[]) => Promise<unknown>

/** Brings the two databases level; false when the link is down or the sync failed. */
interface SyncNow {
  run(): Promise<boolean>
  /** Whether the link to the sim PC is up. */
  connected(): boolean
  /** What to tell the pilot when the link is not up, from where it stands. */
  refusal(): string
  /** Which computer needs updating when the last sync was not tried because their versions differ; null otherwise. */
  versionProblem?(): 'update-this-computer' | 'update-sim-pc' | null
}

/**
 * @param sync The sync that did not end well.
 * @returns What to tell the pilot: why the link is down, which computer to update (trying again cannot help two on different versions), or
 *   that the sync failed.
 */
function notLevel(sync: SyncNow): Error {
  if (!sync.connected()) return new Error(sync.refusal())
  const problem = sync.versionProblem?.()
  return new Error(t(problem ? `errors.simPcVersion.${problem}` : 'errors.simPcSyncFailed'))
}

/** The calls the tracking handlers make instead of acting on a flight themselves, when this computer is a client. */
export interface FlightRelayPort {
  fly(flightId: number): Promise<void>
  start(flightId: number): Promise<void>
  finish(flightId?: number): Promise<void>
  stop(flightId?: number): Promise<void>
  cancel(flightId: number): Promise<void>
  /**
   * Has the sim PC start a free flight.
   *
   * @returns The new flight's id here, or null when it has not reached this computer yet (it is tracking on the sim PC all the same).
   */
  startFree(input: { aircraftId: number | null; fields: FreeFlightFields }): Promise<number | null>
  /** Sets the destination of the free flight the sim PC is tracking. A blank or null code means not set. */
  setDestination(flightId: number, icao: string | null): Promise<void>
  /** Sets the departure of the free flight the sim PC is tracking. A blank or null code means not set. */
  setDeparture(flightId: number, icao: string | null): Promise<void>
}

/** Sends flight commands to the sim PC. */
export class FlightRelay implements FlightRelayPort {
  private target: { sync: SyncNow; ask: Ask } | null = null

  /** @param db This computer's database, which names a flight by its uuid. */
  constructor(private readonly db: WingLogDb) {}

  /**
   * Connects the relay to the link, once it exists.
   *
   * @param sync Brings this computer level with the sim PC, and says whether the link is up.
   * @param ask Asks the sim PC a lookup.
   */
  bind(sync: SyncNow, ask: Ask): void {
    this.target = { sync, ask }
  }

  fly(flightId: number): Promise<void> {
    return this.send('flight.fly', flightId)
  }

  start(flightId: number): Promise<void> {
    return this.send('flight.start', flightId)
  }

  finish(flightId?: number): Promise<void> {
    return this.end('flight.finish', flightId)
  }

  stop(flightId?: number): Promise<void> {
    return this.end('flight.stop', flightId)
  }

  /**
   * Ends the flight on the sim PC, naming it when this computer knows which it is.
   *
   * @param name The command.
   * @param flightId The mirrored flight, as this computer knows it.
   */
  private async end(name: string, flightId: number | undefined): Promise<void> {
    const { ask } = this.connected()
    const uuid = flightId === undefined ? null : getFlightUuidById(this.db, flightId)
    await (uuid ? ask(name, uuid) : ask(name))
  }

  cancel(flightId: number): Promise<void> {
    return this.send('flight.cancel', flightId)
  }

  async startFree(input: { aircraftId: number | null; fields: FreeFlightFields }): Promise<number | null> {
    const { sync, ask } = this.connected()
    if (!sync.connected()) throw new Error(sync.refusal())
    // An aircraft added here a moment ago must reach the sim PC first, which names it by its uuid.
    if (!(await sync.run())) throw notLevel(sync)
    let aircraftUuid: string | null = null
    if (input.aircraftId !== null) {
      aircraftUuid = getAircraftUuidById(this.db, input.aircraftId) ?? null
      if (!aircraftUuid) throw new Error(t('errors.aircraftNotFoundOrRetired', { id: input.aircraftId }))
    }
    // The new flight's uuid is chosen here, so a request the link sends again (a lost answer) names the same flight and the sim PC
    // answers "done" instead of starting a second one.
    const flightUuid = randomUUID()
    const answer = await ask('flight.startFree', { flightUuid, aircraftUuid, ...input.fields })
    // The sim PC has accepted: nothing from here on may fail the press, or a second press would find the flight already tracked.
    const started =
      typeof answer === 'string' && answer.length > 0 && answer.length <= MAX_UUID_CHARS ? answer : flightUuid
    await sync.run().catch((error: unknown) => {
      logger.warn('[flight-relay] sync after a free flight started failed:', error)
      return false
    })
    return getFlightIdByUuid(this.db, started) ?? null
  }

  setDestination(flightId: number, icao: string | null): Promise<void> {
    return this.setAirport('flight.setDestination', flightId, icao)
  }

  setDeparture(flightId: number, icao: string | null): Promise<void> {
    return this.setAirport('flight.setDeparture', flightId, icao)
  }

  /**
   * Has the sim PC set an airport of the free flight it is tracking. The flight is the sim PC's own, so there is nothing to bring over first.
   *
   * @param name The lookup.
   * @param flightId The flight, as this computer knows it.
   * @param icao The airport code, or null for none.
   */
  private async setAirport(name: string, flightId: number, icao: string | null): Promise<void> {
    const { sync, ask } = this.connected()
    const uuid = getFlightUuidById(this.db, flightId)
    if (!uuid) throw new Error('Unknown flight')
    await ask(name, uuid, icao)
    // The sim PC wrote the airport on its row of the flight. Bringing this computer level now lets the screen that asks again see it
    // (a failed sync is not a failed change, and it logs itself).
    await sync.run()
  }

  /**
   * @returns The link. It is bound at start-up, before any window can press a button, so a missing one is a bug, not something to tell the pilot.
   * @throws When nothing has been bound.
   */
  private connected(): { sync: SyncNow; ask: Ask } {
    if (!this.target) throw new Error('The flight relay was used before it was bound to the link')
    return this.target
  }

  /**
   * Brings the sim PC level, so it has the flight, then names the flight to it.
   *
   * @param name The command.
   * @param flightId The flight, as this computer knows it.
   */
  private async send(name: string, flightId: number): Promise<void> {
    const { sync, ask } = this.connected()
    const uuid = getFlightUuidById(this.db, flightId)
    if (!uuid) throw new Error('Unknown flight')
    if (!sync.connected()) throw new Error(sync.refusal())
    // A failed sync with the link up when it ended (the two WingLogs are different versions, say) is not a reconnect to wait for. A link
    // that dropped and came back during the sync reads the same, which is fair: the sync did fail, and trying again is right.
    if (!(await sync.run())) throw notLevel(sync)
    await ask(name, uuid)
  }
}
