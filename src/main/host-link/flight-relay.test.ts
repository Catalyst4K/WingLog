import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createDb, type WingLogDb } from '../db/client'
import { createAircraft, getAircraftUuidById } from '../db/aircraft-repo'
import { createFlight, createFreeFlight, getFlightIdByUuid, getFlightUuidById } from '../db/flight-repo'
import { FlightRelay } from './flight-relay'

/** The refusal's English wording, as a user sees it: the link is down or reconnecting, so try again. */
const NOT_CONNECTED =
  "The sim PC isn't connected right now (the link may be reconnecting). Try again in a moment."

/** The refusal when the link is up but the two WingLogs could not be brought level. */
const SYNC_FAILED =
  "Couldn't bring this computer up to date with the sim PC. Try again, or check Settings → Devices."

describe('FlightRelay', () => {
  let db: WingLogDb
  let flightId: number
  let uuid: string
  const calls: string[] = []

  beforeEach(() => {
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
    const aircraftId = createAircraft(db, { registration: 'G-TEST', icaoType: 'A320' }).id
    flightId = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC', status: 'planned' }).id
    uuid = getFlightUuidById(db, flightId) as string
    calls.length = 0
  })

  /** @param syncOk Whether the sync ends well. @param connected Whether the link is up before the sync; `linkAfterSync` is whether it is after. */
  function bound(
    syncOk = true,
    connected = true,
    linkAfterSync = connected,
    refusal = NOT_CONNECTED
  ): FlightRelay {
    let up = connected
    const relay = new FlightRelay(db)
    relay.bind(
      {
        run: () => {
          calls.push('sync')
          up = linkAfterSync
          return Promise.resolve(syncOk)
        },
        connected: () => up,
        refusal: () => (up ? '' : refusal)
      },
      (name, ...args) => {
        calls.push(`${name}:${args.join(',')}`)
        return Promise.resolve(undefined)
      }
    )
    return relay
  }

  it('brings the sim PC level, then names the flight to it by uuid', async () => {
    const relay = bound()
    await relay.fly(flightId)
    await relay.start(flightId)
    await relay.cancel(flightId)
    expect(calls).toEqual([
      'sync',
      `flight.fly:${uuid}`,
      'sync',
      `flight.start:${uuid}`,
      'sync',
      `flight.cancel:${uuid}`
    ])
  })

  it('finishes and stops without naming a flight or syncing first', async () => {
    const relay = bound()
    await relay.finish()
    await relay.stop()
    await relay.finish(flightId)
    await relay.stop(flightId)
    expect(calls).toEqual(['flight.finish:', 'flight.stop:', `flight.finish:${uuid}`, `flight.stop:${uuid}`])
  })

  it('refuses Cancel and Start with the reconnecting message while the link is down, without trying to sync', async () => {
    await expect(bound(false, false).cancel(flightId)).rejects.toThrow(NOT_CONNECTED)
    await expect(bound(false, false).start(flightId)).rejects.toThrow(NOT_CONNECTED)
    expect(calls).toEqual([])
  })

  it('says the link may be reconnecting when it drops during the sync', async () => {
    await expect(bound(false, true, false).start(flightId)).rejects.toThrow(NOT_CONNECTED)
    expect(calls).toEqual(['sync'])
  })

  it('tells the pilot what the link says, so after Forget every button says to pair', async () => {
    const NOT_PAIRED = "This computer isn't paired with a sim PC. Pair it in Settings → Devices."
    await expect(bound(false, false, false, NOT_PAIRED).cancel(flightId)).rejects.toThrow(NOT_PAIRED)
    await expect(bound(false, true, false, NOT_PAIRED).start(flightId)).rejects.toThrow(NOT_PAIRED)
  })

  it('says the sync failed, not that the link is reconnecting, when the link is up when the sync ends badly (also if it dropped and came back during it)', async () => {
    await expect(bound(false, true, true).cancel(flightId)).rejects.toThrow(SYNC_FAILED)
    expect(calls).toEqual(['sync'])
  })

  it('has the sim PC set an airport of the free flight it tracks, then brings this computer level so the screen reads it back', async () => {
    const relay = bound()
    await relay.setDestination(flightId, 'EGCC')
    await relay.setDeparture(flightId, null)
    expect(calls).toEqual([
      `flight.setDestination:${uuid},EGCC`,
      'sync',
      `flight.setDeparture:${uuid},`,
      'sync'
    ])
  })

  it('names the computer to update when the two versions differ, rather than asking to try again', async () => {
    for (const [problem, text] of [
      ['update-this-computer', 'Update WingLog on this computer'],
      ['update-sim-pc', 'Update WingLog on the sim PC']
    ] as const) {
      const relay = new FlightRelay(db)
      const ask = vi.fn(() => Promise.resolve(undefined))
      relay.bind(
        {
          run: () => Promise.resolve(false),
          connected: () => true,
          refusal: () => '',
          versionProblem: () => problem
        },
        ask
      )
      await expect(relay.fly(flightId)).rejects.toThrow(text)
      expect(ask).not.toHaveBeenCalled()
    }
  })

  it('does not sync after an airport the sim PC refused, and passes the refusal on', async () => {
    const run = vi.fn(() => Promise.resolve(true))
    const relay = new FlightRelay(db)
    relay.bind({ run, connected: () => true, refusal: () => '' }, () =>
      Promise.reject(new Error('Not a valid airport code'))
    )
    await expect(relay.setDestination(flightId, 'x!')).rejects.toThrow('Not a valid airport code')
    await expect(relay.setDeparture(9999, 'EGLL')).rejects.toThrow('Unknown flight')
    expect(run).not.toHaveBeenCalled()
  })

  describe('a free flight started on the sim PC', () => {
    const FIELDS = {
      simRegistration: 'G-SIMA',
      simIcaoType: 'C172',
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      flightNumber: 'BA1'
    }

    /** A relay whose sim PC answers a startFree with `answer`; `sync` ends well once per call in `syncs`. */
    function startingRelay(answer: unknown, syncs: boolean[] = [true, true]) {
      const ask = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve(answer))
      const run = vi.fn(() => Promise.resolve(syncs.shift() ?? true))
      const relay = new FlightRelay(db)
      relay.bind({ run, connected: () => true, refusal: () => NOT_CONNECTED }, ask)
      return { relay, ask, run }
    }

    it('brings the sim PC level, names the fleet aircraft by uuid and a flight uuid of its own, and answers with the flight once it has arrived', async () => {
      const aircraftId = createAircraft(db, { registration: 'G-FLET', icaoType: 'C172' }).id
      const aircraftUuid = getAircraftUuidById(db, aircraftId) as string
      const { relay, ask, run } = startingRelay(undefined)
      // The sim PC answers with the uuid it made; make it the one the relay chose, as the real one does.
      ask.mockImplementationOnce((_name, request) => {
        const made = (request as { flightUuid: string }).flightUuid
        createFreeFlight(db, {
          aircraftId,
          depIcao: 'EGLL',
          arrIcao: 'EGCC',
          flightNumber: null,
          fuelOutKg: 0,
          uuid: made
        })
        return Promise.resolve(made)
      })
      const id = await relay.startFree({ aircraftId, fields: FIELDS })
      expect(run).toHaveBeenCalledTimes(2)
      const [name, request] = ask.mock.calls[0] as [string, Record<string, unknown>]
      expect(name).toBe('flight.startFree')
      expect(request).toMatchObject({ aircraftUuid, ...FIELDS })
      expect(typeof request.flightUuid).toBe('string')
      expect(id).toBe(getFlightIdByUuid(db, request.flightUuid as string))
      expect(id).not.toBeNull()
    })

    it("names no fleet aircraft for the sim's own, and answers null while the flight has not reached this computer", async () => {
      const { relay, ask } = startingRelay('flight-that-has-not-arrived')
      expect(await relay.startFree({ aircraftId: null, fields: FIELDS })).toBeNull()
      expect(ask.mock.calls[0][1]).toMatchObject({ aircraftUuid: null, simRegistration: 'G-SIMA' })
    })

    it('does not fail after the sim PC accepted: the follow-up sync failing or throwing still answers', async () => {
      const failing = startingRelay('x')
      failing.run.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      expect(await failing.relay.startFree({ aircraftId: null, fields: FIELDS })).toBeNull()
      const throwing = startingRelay('x')
      throwing.run.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('link dropped'))
      expect(await throwing.relay.startFree({ aircraftId: null, fields: FIELDS })).toBeNull()
    })

    it('ignores an answer that is not a short uuid, and looks for the flight it named', async () => {
      const { relay } = startingRelay({ not: 'a string' })
      expect(await relay.startFree({ aircraftId: null, fields: FIELDS })).toBeNull()
    })

    it('refuses with the reconnecting message while the link is down, or the sync failed, and asks nothing', async () => {
      const down = new FlightRelay(db)
      const ask = vi.fn(() => Promise.resolve(undefined))
      down.bind(
        { run: () => Promise.resolve(true), connected: () => false, refusal: () => NOT_CONNECTED },
        ask
      )
      await expect(down.startFree({ aircraftId: null, fields: FIELDS })).rejects.toThrow(NOT_CONNECTED)
      const failed = startingRelay('x', [false])
      await expect(failed.relay.startFree({ aircraftId: null, fields: FIELDS })).rejects.toThrow(SYNC_FAILED)
      expect(ask).not.toHaveBeenCalled()
      expect(failed.ask).not.toHaveBeenCalled()
    })

    it('refuses an aircraft this computer has not got a uuid for, and passes the sim PC refusal on', async () => {
      const { relay, ask } = startingRelay('x')
      await expect(relay.startFree({ aircraftId: 9999, fields: FIELDS })).rejects.toThrow()
      expect(ask).not.toHaveBeenCalled()
      const refusing = startingRelay('x')
      refusing.ask.mockRejectedValueOnce(new Error('A flight is planned here'))
      await expect(refusing.relay.startFree({ aircraftId: null, fields: FIELDS })).rejects.toThrow(
        'A flight is planned here'
      )
      // Refused, so nothing to bring level afterwards.
      expect(refusing.run).toHaveBeenCalledTimes(1)
    })
  })

  it('refuses a flight it does not know, and everything before it is bound to a link (a bug, with a plain message that is not translated)', async () => {
    await expect(bound().fly(9999)).rejects.toThrow('Unknown flight')
    const unbound = new FlightRelay(db)
    await expect(unbound.fly(flightId)).rejects.toThrow('before it was bound')
    await expect(unbound.finish()).rejects.toThrow('before it was bound')
    expect(vi.isMockFunction(unbound.stop)).toBe(false)
  })
})
