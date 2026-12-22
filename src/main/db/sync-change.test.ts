/**
 * The change counter's guard tests (winglog-backend docs/plans/sync-cursors.md). drizzle-kit does not know about triggers, so a later migration
 * that recreates one of the four synced tables would drop its triggers without a word, and sync would quietly stop seeing changes. These tests
 * fail if that happens, and check that the repo functions the app really writes with each leave a mark.
 */
import { readFileSync } from 'node:fs'
import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createAircraft,
  deleteAircraft,
  replaceAircraft,
  retireAircraft,
  reviveAircraft,
  unretireAircraft,
  updateAircraft
} from './aircraft-repo'
import { mergeEmptyAircraft } from './aircraft-merge-repo'
import { createDb, type WingLogDb } from './client'
import { addInvoicesForFlight } from './flight-invoice-repo'
import { createAirline, deleteAirline, updateAirline } from './airline-repo'
import { setEstimatedTrack } from './flight-estimated-track-repo'
import { addGoAround } from './flight-go-arounds-repo'
import {
  abandonAllPlanned,
  abandonFlight,
  completeFlight,
  createFlight,
  deleteFlight,
  finalizeFuelOut,
  linkAircraftToFlight,
  recordOff,
  recordOn,
  setArrIcao,
  setDepIcao,
  setFlownRoute,
  setParkedStand,
  setSelectedProcedures,
  startFlight
} from './flight-repo'
import { deleteOwnRoutine, saveOwnRoutine } from './gsx-routine-repo'
import { correctLandingsForDisplacedThresholds } from './landing-displacement'
import { createLanding } from './landing-repo'
import { rescoreLandings } from './landing-score-store'
import { setFlightOnline } from '../online/flight-online'
import {
  createScheduledFlight,
  deleteScheduledFlight,
  linkScheduledFlightToFlight,
  updateScheduledFlight
} from './scheduled-flight-repo'
import {
  aircraft,
  airline,
  flight,
  flightInvoice,
  gsxRoutine,
  landing,
  navdataRunway,
  scheduledFlight,
  syncChange
} from './schema'

describe('the sync change counter', () => {
  let db: WingLogDb
  let sqlite: ReturnType<typeof createDb>['sqlite']

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    sqlite = created.sqlite
  })

  const seqOf = (tableName: string, uuid: string): number | undefined =>
    db
      .select()
      .from(syncChange)
      .where(and(eq(syncChange.tableName, tableName), eq(syncChange.uuid, uuid)))
      .get()?.seq

  const uuidOf = (table: 'aircraft' | 'flight', id: number): string =>
    (table === 'aircraft'
      ? db.select().from(aircraft).where(eq(aircraft.id, id)).get()?.uuid
      : db.select().from(flight).where(eq(flight.id, id)).get()?.uuid) as string

  const LANDING = {
    seq: 1,
    icao: null,
    touchdownTsUtc: '2026-04-12T23:30:00.000Z',
    verticalSpeedMs: -1.2,
    gForce: 1.3,
    pitchDeg: 2,
    bankDeg: 0.5,
    headingTrueDeg: 270,
    indicatedAirspeedMs: 70,
    groundSpeedMs: 68,
    windSpeedMs: 5,
    windDirectionDeg: 260,
    headwindMs: null,
    crosswindMs: null,
    crabDeg: null,
    runwayIdent: null,
    distanceFromThresholdM: null,
    centrelineOffsetM: null,
    flapSetting: null,
    touchdownSource: 'derived',
    runwaySource: null
  } as const

  const RECEIPT = {
    serviceGroup: 'fuel',
    receiptId: 'r1',
    issuedUtc: '2026-04-12T22:00:00Z',
    icao: 'EGLL',
    tail: 'G-ABCD',
    operator: null,
    totalUsd: 1,
    totalText: '£1',
    sourceHtmlPath: '/tmp/r1.html',
    receiptJson: '{}'
  } as const

  describe('the guard', () => {
    it('has an insert, an update and a delete trigger on each of the seven synced tables', () => {
      const names = (
        sqlite
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync_change%' ORDER BY name"
          )
          .all() as {
          name: string
        }[]
      ).map((row) => row.name)
      const expected = [
        'aircraft',
        'flight',
        'landing',
        'flight_invoice',
        'gsx_routine',
        'airline',
        'scheduled_flight'
      ].flatMap((table) => ['insert', 'update', 'delete'].map((kind) => `sync_change_${table}_${kind}`))
      expect(names).toEqual(expected.sort())
    })

    it('numbers the rows a database already had, oldest first, when the migration runs', () => {
      // The migration's own backfill statements, run again over rows the triggers had already counted.
      const plane = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const trip = createFlight(db, { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      db.update(aircraft)
        .set({ updatedAt: '2026-01-02T00:00:00.000Z' })
        .where(eq(aircraft.id, plane.id))
        .run()
      db.update(flight).set({ updatedAt: '2026-01-01T00:00:00.000Z' }).where(eq(flight.id, trip.id)).run()
      sqlite.exec('DELETE FROM sync_change')

      const migration = readFileSync('drizzle/0043_sync_change_triggers.sql', 'utf8')
      const backfill = migration
        .split('--> statement-breakpoint')
        .filter((statement) => /^\s*INSERT INTO sync_change/.test(statement))
      expect(backfill).toHaveLength(4)
      for (const statement of backfill) sqlite.exec(statement)

      const rows = db.select().from(syncChange).all()
      expect(rows.map((row) => `${row.tableName}:${row.uuid}`).sort()).toEqual(
        [`aircraft:${uuidOf('aircraft', plane.id)}`, `flight:${uuidOf('flight', trip.id)}`].sort()
      )
      expect(rows.every((row) => row.origin === null)).toBe(true)
    })
  })

  describe('every way the app writes a synced row leaves a mark', () => {
    it('creating an aircraft, a flight, a landing and a receipt', () => {
      const plane = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const trip = createFlight(db, { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      createLanding(db, { flightId: trip.id, ...LANDING })
      addInvoicesForFlight(db, trip.id, [RECEIPT])

      expect(seqOf('aircraft', uuidOf('aircraft', plane.id))).toBeDefined()
      expect(seqOf('flight', uuidOf('flight', trip.id))).toBeDefined()
      const landingRow = db.select().from(landing).get()
      const invoiceRow = db.select().from(flightInvoice).get()
      expect(seqOf('landing', landingRow?.uuid as string)).toBeDefined()
      expect(seqOf('flightInvoice', invoiceRow?.uuid as string)).toBeDefined()
    })

    it('editing, retiring and replacing an aircraft, and setting a flight’s flown route', () => {
      const plane = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const other = createAircraft(db, { registration: 'G-WXYZ', icaoType: 'A320' })
      const trip = createFlight(db, { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      const planeUuid = uuidOf('aircraft', plane.id)
      const tripUuid = uuidOf('flight', trip.id)

      let before = seqOf('aircraft', planeUuid) as number
      updateAircraft(db, { id: plane.id, registration: 'G-ABCE', icaoType: 'A320' } as never)
      expect(seqOf('aircraft', planeUuid)).toBeGreaterThan(before)

      before = seqOf('flight', tripUuid) as number
      setFlownRoute(db, trip.id, '[]')
      expect(seqOf('flight', tripUuid)).toBeGreaterThan(before)

      before = seqOf('aircraft', uuidOf('aircraft', other.id)) as number
      retireAircraft(db, other.id)
      expect(seqOf('aircraft', uuidOf('aircraft', other.id))).toBeGreaterThan(before)

      before = seqOf('flight', tripUuid) as number
      const replacement = createAircraft(db, { registration: 'G-NEW1', icaoType: 'A320' })
      replaceAircraft(db, { retiredId: plane.id, replacementId: replacement.id })
      expect(seqOf('flight', tripUuid)).toBeGreaterThan(before) // its flights moved to the replacement
    })

    it('deleting a flight marks the flight and the landing and receipt under it', () => {
      const plane = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const trip = createFlight(db, { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      createLanding(db, { flightId: trip.id, ...LANDING })
      addInvoicesForFlight(db, trip.id, [RECEIPT])
      const landingUuid = db.select().from(landing).get()?.uuid as string
      const invoiceUuid = db.select().from(flightInvoice).get()?.uuid as string
      const before = [
        seqOf('flight', uuidOf('flight', trip.id)),
        seqOf('landing', landingUuid),
        seqOf('flightInvoice', invoiceUuid)
      ] as number[]

      deleteFlight(db, trip.id)

      expect(seqOf('flight', uuidOf('flight', trip.id))).toBeGreaterThan(before[0])
      expect(seqOf('landing', landingUuid)).toBeGreaterThan(before[1])
      expect(seqOf('flightInvoice', invoiceUuid)).toBeGreaterThan(before[2])
    })

    it('soft-deleting an aircraft', () => {
      const plane = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const before = seqOf('aircraft', uuidOf('aircraft', plane.id)) as number
      deleteAircraft(db, plane.id)
      expect(seqOf('aircraft', uuidOf('aircraft', plane.id))).toBeGreaterThan(before)
    })
  })

  describe('an edit to a row stamped ahead of this clock is stamped later than it (sync-stamps.md)', () => {
    /** What a computer with a fast clock left on a row: the edit that replaces it must still be the later one. */
    const AHEAD = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const tables = { aircraft, flight, landing, flightInvoice, gsxRoutine, airline, scheduledFlight }
    type Name = keyof typeof tables

    const stampAhead = (...names: Name[]): void => {
      for (const name of names) db.update(tables[name]).set({ updatedAt: AHEAD }).run()
    }
    const rowsOf = (name: Name): { updatedAt: string | null; fieldTimes?: string | null }[] =>
      db.select().from(tables[name]).all()

    /**
     * Every row of the table (each test makes one, or all it makes are edited) is later than AHEAD, and so is the time of each field named.
     */
    const expectLater = (name: Name, ...units: string[]): void => {
      const rows = rowsOf(name)
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) {
        expect(row.updatedAt! > AHEAD, `${name} ${row.updatedAt}`).toBe(true)
        const times = JSON.parse(row.fieldTimes ?? '{}') as Record<string, string>
        for (const unit of units) expect(times[unit], `${name}.${unit}`).toBe(row.updatedAt)
      }
    }

    const plane = (registration = 'G-ABCD') => createAircraft(db, { registration, icaoType: 'A320' })
    const trip = (aircraftId: number) => createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' })
    const company = () =>
      createAirline(db, { name: 'Test Air', icao: 'TST', colour: '#112233', hubIcao: 'EGLL' })
    const rota = (aircraftId: number) =>
      createScheduledFlight(db, {
        aircraftId,
        depIcao: 'EGLL',
        arrIcao: 'EGCC',
        scheduledOutUtc: '2027-01-01T10:00:00.000Z'
      })

    it.each([
      ['updateAircraft', (id: number) => updateAircraft(db, { id, operator: 'Other' }), 'operator'],
      ['deleteAircraft', (id: number) => deleteAircraft(db, id), 'deletedAt'],
      ['retireAircraft', (id: number) => retireAircraft(db, id), 'retiredAt']
    ])('%s', (_name, edit, unit) => {
      const { id } = plane()
      stampAhead('aircraft')

      edit(id)

      expectLater('aircraft', unit)
    })

    it('unretireAircraft and reviveAircraft', () => {
      const { id } = plane()
      retireAircraft(db, id)
      stampAhead('aircraft')
      unretireAircraft(db, id)
      expectLater('aircraft', 'retiredAt')

      deleteAircraft(db, id)
      stampAhead('aircraft')
      reviveAircraft(db, uuidOf('aircraft', id))
      expectLater('aircraft', 'deletedAt')
    })

    it('replaceAircraft: the retired aircraft, its flight and its scheduled flight', () => {
      const old = plane()
      trip(old.id)
      rota(old.id)
      const next = plane('G-NEXT')
      stampAhead('aircraft', 'flight', 'scheduledFlight')

      replaceAircraft(db, { retiredId: old.id, replacementId: next.id })

      expect(db.select().from(aircraft).where(eq(aircraft.id, old.id)).get()!.updatedAt! > AHEAD).toBe(true)
      expectLater('flight', 'aircraftId')
      expectLater('scheduledFlight', 'aircraftId')
    })

    it.each([
      ['setArrIcao', (id: number) => setArrIcao(db, id, 'EGPH'), 'arrIcao'],
      ['setDepIcao', (id: number) => setDepIcao(db, id, 'EGPH'), 'depIcao'],
      ['startFlight', (id: number) => startFlight(db, id, 5000), 'status'],
      ['finalizeFuelOut', (id: number) => finalizeFuelOut(db, id, 5100), 'fuelOutKg'],
      ['recordOff', (id: number) => recordOff(db, id), 'actualOffUtc'],
      ['recordOn', (id: number) => recordOn(db, id), 'actualOnUtc'],
      ['abandonAllPlanned', () => abandonAllPlanned(db), 'status'],
      ['setFlownRoute', (id: number) => setFlownRoute(db, id, '[]'), 'flownRouteJson'],
      ['setEstimatedTrack', (id: number) => setEstimatedTrack(db, id, '[]'), 'estimatedTrackJson'],
      [
        'setSelectedProcedures',
        (id: number) =>
          setSelectedProcedures(db, id, {
            departureRunway: '27L',
            sidIdent: null,
            sidTransition: null,
            starIdent: null,
            starTransition: null,
            approachIdent: null,
            approachTransition: null,
            arrivalIcao: 'EGCC'
          }),
        'procedures'
      ],
      ['setParkedStand', (id: number) => setParkedStand(db, id, 'EGCC', 'A1'), 'stand'],
      ['setFlightOnline', (id: number) => setFlightOnline(db, id, 'vatsim', 'TST1'), 'online'],
      [
        'addGoAround',
        (id: number) =>
          addGoAround(db, id, { atUtc: '2026-04-12T23:00:00.000Z', kind: 'approach', icao: 'EGCC' }),
        null // go-arounds travel with the row and have no field time
      ]
    ])('%s', (_name, edit, unit) => {
      const { id } = trip(plane().id)
      stampAhead('flight')

      edit(id)

      expectLater('flight', ...(unit ? [unit] : []))
    })

    it('linkAircraftToFlight', () => {
      const first = plane()
      const { id } = trip(first.id)
      const other = plane('G-NEXT')
      stampAhead('flight')

      linkAircraftToFlight(db, id, other.id)

      expectLater('flight', 'aircraftId')
    })

    it('completeFlight: the flight, the aircraft it parks and its scheduled flight', () => {
      const own = plane()
      const planned = rota(own.id)
      const { id } = trip(own.id)
      expect(linkScheduledFlightToFlight(db, planned.uuid, uuidOf('flight', id))).toBe(true)
      startFlight(db, id, 5000)
      stampAhead('flight', 'aircraft', 'scheduledFlight')

      completeFlight(db, id, 3000)

      expectLater('flight', 'status')
      expectLater('aircraft', 'currentIcao')
      expectLater('scheduledFlight', 'deletedAt')
    })

    it.each([
      ['deleteFlight', (id: number) => deleteFlight(db, id, true)],
      ['abandonFlight', (id: number) => abandonFlight(db, id)]
    ])('%s: the flight, its landing and its receipt', (name, remove) => {
      const own = plane()
      const { id } = trip(own.id)
      startFlight(db, id, 5000)
      completeFlight(db, id, 3000)
      createLanding(db, { flightId: id, ...LANDING })
      addInvoicesForFlight(db, id, [RECEIPT])
      stampAhead('flight', 'landing', 'flightInvoice', 'aircraft')

      remove(id)

      expectLater('flight', 'deletedAt')
      expectLater('landing', 'deletedAt')
      expectLater('flightInvoice')
      // Only the delete that was asked to puts the aircraft back.
      if (name === 'deleteFlight') expectLater('aircraft', 'currentIcao')
    })

    it('updateScheduledFlight, linkScheduledFlightToFlight and deleteScheduledFlight', () => {
      const own = plane()
      const planned = rota(own.id)
      const { id } = trip(own.id)

      stampAhead('scheduledFlight')
      updateScheduledFlight(db, { id: planned.id, arrIcao: 'EGPH' })
      expectLater('scheduledFlight', 'arrIcao')

      stampAhead('scheduledFlight')
      expect(linkScheduledFlightToFlight(db, planned.uuid, uuidOf('flight', id))).toBe(true)
      expectLater('scheduledFlight', 'flightUuid')

      stampAhead('scheduledFlight')
      deleteScheduledFlight(db, planned.id)
      expectLater('scheduledFlight', 'deletedAt')
    })

    it('updateAirline', () => {
      const own = company()
      stampAhead('airline')

      updateAirline(db, { id: own.id, name: 'Renamed Air' })

      expectLater('airline')
    })

    it.each([
      ['keeping its aircraft', true],
      ['retiring its aircraft', false]
    ])(
      'deleteAirline, %s: the airline, the aircraft and their scheduled flights',
      (_name, keepAircraftActive) => {
        const own = company()
        const flown = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320', airlineId: own.id })
        rota(flown.id)
        stampAhead('airline', 'aircraft', 'scheduledFlight')

        deleteAirline(db, own.id, { keepAircraftActive })

        expectLater('airline')
        expectLater('aircraft', 'airlineId')
        expectLater('scheduledFlight', 'deletedAt')
      }
    )

    it('a GSX routine saved again, and deleted', () => {
      const routine = { id: 'own-1', name: 'Mine' } as unknown as Parameters<typeof saveOwnRoutine>[1]
      saveOwnRoutine(db, routine)
      stampAhead('gsxRoutine')
      saveOwnRoutine(db, { ...routine, name: 'Mine too' })
      expectLater('gsxRoutine')

      stampAhead('gsxRoutine')
      deleteOwnRoutine(db, 'own-1')
      expectLater('gsxRoutine')
    })

    it('a landing written again, and scored again', () => {
      const { id } = trip(plane().id)
      createLanding(db, { flightId: id, ...LANDING })
      stampAhead('landing')
      createLanding(db, { flightId: id, ...LANDING, gForce: 1.5 })
      expectLater('landing', 'gForce')

      db.update(landing).set({ scoreJson: null, updatedAt: AHEAD }).run()
      expect(rescoreLandings(db)).toBe(1)
      expectLater('landing', 'scoreJson')
    })

    it('a landing moved for a displaced threshold', () => {
      const { id } = trip(plane().id)
      db.insert(navdataRunway)
        .values({
          icao: 'ENBR',
          ident: '17',
          headingTrueDeg: 170.56,
          lengthM: 2982.91,
          widthM: 45.24,
          surface: 4,
          thresholdLat: 60.3066,
          thresholdLon: 5.2137,
          displacedThresholdM: 270,
          source: 'sim-facility',
          fetchedAt: '2026-10-12T10:19:46.706Z'
        })
        .run()
      createLanding(db, {
        flightId: id,
        ...LANDING,
        icao: 'ENBR',
        runwayIdent: '17',
        distanceFromThresholdM: 730,
        runwaySource: 'sim'
      })
      stampAhead('landing')

      expect(correctLandingsForDisplacedThresholds(db, 'ENBR')).toBe(1)

      expectLater('landing', 'runway')
    })
  })

  describe('the counter itself', () => {
    it('keeps one entry per row, always with a higher number than before, and resets origin when the row is changed here', () => {
      const plane = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const uuid = uuidOf('aircraft', plane.id)
      const first = seqOf('aircraft', uuid) as number
      db.update(syncChange).set({ origin: 'cloud' }).where(eq(syncChange.uuid, uuid)).run()

      updateAircraft(db, { id: plane.id, registration: 'G-ABCE', icaoType: 'A320' } as never)
      updateAircraft(db, { id: plane.id, registration: 'G-ABCF', icaoType: 'A320' } as never)

      const entries = db.select().from(syncChange).where(eq(syncChange.uuid, uuid)).all()
      expect(entries).toHaveLength(1)
      expect(entries[0].seq).toBeGreaterThan(first + 1)
      expect(entries[0].origin).toBeNull()
    })

    it('never reuses a number, even after the highest entry is gone', () => {
      const a = createAircraft(db, { registration: 'G-AAAA', icaoType: 'A320' })
      const b = createAircraft(db, { registration: 'G-BBBB', icaoType: 'A320' })
      const highest = seqOf('aircraft', uuidOf('aircraft', b.id)) as number
      sqlite.prepare('DELETE FROM aircraft WHERE id = ?').run(b.id)
      const c = createAircraft(db, { registration: 'G-CCCC', icaoType: 'A320' })
      expect(seqOf('aircraft', uuidOf('aircraft', c.id))).toBeGreaterThan(highest)
      expect(seqOf('aircraft', uuidOf('aircraft', a.id))).toBeLessThan(highest)
    })

    it('drops an aircraft’s entry when its row is deleted outright, as a fold of an empty copy does', () => {
      const real = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' })
      const copy = createAircraft(db, { registration: 'G-OLDX', icaoType: 'A320' })
      const copyUuid = uuidOf('aircraft', copy.id)
      expect(seqOf('aircraft', copyUuid)).toBeDefined()

      mergeEmptyAircraft(db, copy.id, real.id)

      expect(seqOf('aircraft', copyUuid)).toBeUndefined()
      expect(seqOf('aircraft', uuidOf('aircraft', real.id))).toBeDefined()
    })

    it('does not count a row that has no uuid yet', () => {
      sqlite
        .prepare(
          "INSERT INTO aircraft (registration, icao_type, created_at) VALUES ('G-NOID', 'A320', '2026-01-01')"
        )
        .run()
      expect(db.select().from(syncChange).all()).toEqual([])
    })
  })
})
