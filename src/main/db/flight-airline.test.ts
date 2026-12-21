/**
 * Which airline a flight is flown for (winglog-backend's docs/plans/virtual-airline.md, step 1, D5), through every way a flight is made, and
 * what the fleet and logbook files carry about it.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAircraft, getAircraftByRegistration, updateAircraft } from './aircraft-repo'
import { exportAircraft, importAircraft } from './aircraft-import-export'
import { createAirline, deleteAirline } from './airline-repo'
import { createDb, type WingLogDb } from './client'
import {
  completeFlight,
  createFlight,
  createFreeFlight,
  createHistoricalFlight,
  getFlight,
  linkAircraftToFlight,
  listFlights,
  startFlight
} from './flight-repo'
import { buildLogbookExport, importFlightRows } from './logbook-import'
import { parseLogbook } from './logbook-portable'
import { flight } from './schema'

const { showSaveDialog, showOpenDialog } = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn()
}))

vi.mock('electron', () => ({
  dialog: { showSaveDialog, showOpenDialog }
}))

const FAKE_WINDOW = {} as BrowserWindow

describe('the airline of a flight', () => {
  let db: WingLogDb
  let dir: string

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    dir = mkdtempSync(join(tmpdir(), 'winglog-flight-airline-'))
    showSaveDialog.mockReset()
    showOpenDialog.mockReset()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const lantau = (): ReturnType<typeof createAirline> =>
    createAirline(db, { name: 'Lantau Air', icao: 'LTX', iata: 'Q7' })
  const planeIn = (airlineId: number | null, registration = 'B-HSL'): number =>
    createAircraft(db, { registration, icaoType: 'A320', airlineId }).id

  describe('each way a flight is made', () => {
    it("a planned flight takes its aircraft's airline", () => {
      const airline = lantau()

      expect(
        createFlight(db, { aircraftId: planeIn(airline.id), depIcao: 'VHHH', arrIcao: 'RPLL' }).airlineId
      ).toBe(airline.id)
    })

    it('a planned flight for a personal aircraft has none', () => {
      expect(
        createFlight(db, { aircraftId: planeIn(null), depIcao: 'VHHH', arrIcao: 'RPLL' }).airlineId
      ).toBeNull()
    })

    it("a free flight takes its aircraft's airline, and has none without an aircraft", () => {
      const airline = lantau()
      const fields = {
        simRegistration: null,
        simIcaoType: null,
        simTitle: null,
        flightNumber: null,
        depIcao: 'VHHH',
        arrIcao: 'RPLL',
        fuelOutKg: 5000,
        simVersion: 'test'
      }

      expect(createFreeFlight(db, { ...fields, aircraftId: planeIn(airline.id) }).airlineId).toBe(airline.id)
      expect(createFreeFlight(db, { ...fields, aircraftId: null }).airlineId).toBeNull()
    })

    it("adding an aircraft to a free flight afterwards gives the flight the aircraft's airline", () => {
      const airline = lantau()
      const free = createFreeFlight(db, {
        aircraftId: null,
        simRegistration: 'B-HSL',
        simIcaoType: 'A320',
        simTitle: 'Sim title',
        flightNumber: null,
        depIcao: 'VHHH',
        arrIcao: 'RPLL',
        fuelOutKg: 5000,
        simVersion: 'test'
      })
      expect(free.airlineId).toBeNull()

      expect(linkAircraftToFlight(db, free.id, planeIn(airline.id))?.airlineId).toBe(airline.id)
    })

    it('a flight already flown keeps its airline when the aircraft moves, and a later flight takes the new one (D5)', () => {
      const first = lantau()
      const second = createAirline(db, { name: 'Kestrel Atlantic' })
      const id = planeIn(first.id)
      const flown = createFlight(db, { aircraftId: id, depIcao: 'VHHH', arrIcao: 'RPLL' })
      startFlight(db, flown.id, 5000, 'test')
      completeFlight(db, flown.id, 3000)

      updateAircraft(db, { id, airlineId: second.id })
      const later = createFlight(db, { aircraftId: id, depIcao: 'RPLL', arrIcao: 'VHHH' })

      expect(getFlight(db, flown.id)?.airlineId).toBe(first.id)
      expect(later.airlineId).toBe(second.id)
    })

    it('a historical (imported) flight has none, whatever the aircraft is in', () => {
      const airline = lantau()

      const trip = createHistoricalFlight(db, {
        aircraftId: planeIn(airline.id),
        depIcao: 'EGLL',
        arrIcao: 'EGCC',
        flightNumber: null,
        actualOutUtc: '2026-10-01T12:00:00Z',
        actualInUtc: '2026-10-01T13:00:00Z'
      })

      expect(trip.airlineId).toBeNull()
    })
  })

  describe('the fleet file', () => {
    it('carries the airline by name and ICAO, personal as nothing', async () => {
      const airline = lantau()
      planeIn(airline.id, 'B-HSL')
      planeIn(null, 'G-ABCD')
      const filePath = join(dir, 'fleet.json')
      showSaveDialog.mockResolvedValue({ canceled: false, filePath })

      await exportAircraft(db, FAKE_WINDOW)

      const written = JSON.parse(readFileSync(filePath, 'utf-8')) as Record<string, unknown>[]
      expect(written.map((r) => [r.registration, r.airlineName, r.airlineIcao])).toEqual([
        ['B-HSL', 'Lantau Air', 'LTX'],
        ['G-ABCD', null, null]
      ])
      expect(written.every((r) => !('airlineId' in r))).toBe(true)
    })

    it('puts an imported aircraft in the airline here that matches, else personal, and never makes an airline', async () => {
      const mine = lantau()
      const filePath = join(dir, 'fleet.json')
      writeFileSync(
        filePath,
        JSON.stringify([
          { registration: 'B-AAA', icaoType: 'A320', airlineName: 'lantau air', airlineIcao: null },
          { registration: 'B-BBB', icaoType: 'A320', airlineName: 'Nowhere Air', airlineIcao: 'NWA' },
          { registration: 'B-CCC', icaoType: 'A320' }
        ])
      )
      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [filePath] })

      const summary = await importAircraft(db, FAKE_WINDOW)

      expect(summary).toMatchObject({ imported: 3, skipped: [] })
      expect(getAircraftByRegistration(db, 'B-AAA')?.airlineId).toBe(mine.id)
      expect(getAircraftByRegistration(db, 'B-BBB')?.airlineId).toBeNull()
      expect(getAircraftByRegistration(db, 'B-CCC')?.airlineId).toBeNull()
    })

    it('ignores an airline id in the file: it means nothing on this install', async () => {
      const mine = lantau()
      const filePath = join(dir, 'fleet.json')
      writeFileSync(
        filePath,
        JSON.stringify([{ registration: 'B-AAA', icaoType: 'A320', airlineId: mine.id }])
      )
      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [filePath] })

      await importAircraft(db, FAKE_WINDOW)

      expect(getAircraftByRegistration(db, 'B-AAA')?.airlineId).toBeNull()
    })

    it('ignores an airline name that is far too long to be one, and one in the wrong kind of value', async () => {
      lantau()
      const filePath = join(dir, 'fleet.json')
      writeFileSync(
        filePath,
        JSON.stringify([
          { registration: 'B-AAA', icaoType: 'A320', airlineName: 'x'.repeat(5000) },
          { registration: 'B-BBB', icaoType: 'A320', airlineName: { name: 'Lantau Air' }, airlineIcao: 7 }
        ])
      )
      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [filePath] })

      await importAircraft(db, FAKE_WINDOW)

      expect(getAircraftByRegistration(db, 'B-AAA')?.airlineId).toBeNull()
      expect(getAircraftByRegistration(db, 'B-BBB')?.airlineId).toBeNull()
    })

    it('round-trips a fleet through CSV into another install that has an airline of the same name', async () => {
      const airline = lantau()
      planeIn(airline.id, 'B-HSL')
      const filePath = join(dir, 'fleet.csv')
      showSaveDialog.mockResolvedValue({ canceled: false, filePath })
      await exportAircraft(db, FAKE_WINDOW, 'csv')

      const other = createDb(':memory:')
      migrate(other.db, { migrationsFolder: 'drizzle' })
      const theirs = createAirline(other.db, { name: 'Lantau Air' })
      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [filePath] })
      const summary = await importAircraft(other.db, FAKE_WINDOW, 'csv')

      expect(summary?.imported).toBe(1)
      expect(getAircraftByRegistration(other.db, 'B-HSL')?.airlineId).toBe(theirs.id)
    })
  })

  describe('the logbook file', () => {
    const completedIn = (airlineId: number | null, registration: string): void => {
      const planeId = planeIn(airlineId, registration)
      const trip = createFlight(db, { aircraftId: planeId, depIcao: 'VHHH', arrIcao: 'RPLL' })
      startFlight(db, trip.id, 5000, 'test')
      db.update(flight)
        .set({ actualOutUtc: '2026-12-01T08:00:00.000Z', actualInUtc: '2026-12-01T10:00:00.000Z' })
        .where(eq(flight.id, trip.id))
        .run()
      completeFlight(db, trip.id, 3000)
      db.update(flight).set({ actualInUtc: '2026-12-01T10:00:00.000Z' }).where(eq(flight.id, trip.id)).run()
    }

    it('names the airline of each flight in both formats, even one deleted since', () => {
      const airline = lantau()
      completedIn(airline.id, 'B-HSL')
      completedIn(null, 'G-ABCD')
      deleteAirline(db, airline.id, { keepAircraftActive: true })

      const rows = parseLogbook(buildLogbookExport(db, 'json'), 'json')
      const csvRows = parseLogbook(buildLogbookExport(db, 'csv'), 'csv')

      for (const parsed of [rows, csvRows]) {
        const byRegistration = Object.fromEntries(
          parsed.map((row) => ('record' in row ? [row.record.registration, row.record] : ['', null]))
        )
        expect(byRegistration['B-HSL']).toMatchObject({ airlineName: 'Lantau Air', airlineIcao: 'LTX' })
        expect(byRegistration['G-ABCD']).toMatchObject({ airlineName: null, airlineIcao: null })
      }
    })

    it('joins an imported flight to the airline here that matches, else personal', () => {
      const mine = lantau()
      const data = {
        depIcao: 'VHHH',
        arrIcao: 'RPLL',
        registration: 'B-HSL',
        icaoType: 'A320',
        flightNumber: null,
        actualOutUtc: '2026-12-01T08:00:00.000Z',
        actualInUtc: '2026-12-01T10:00:00.000Z'
      }

      importFlightRows(db, [
        { label: 'one', data: { ...data, airlineName: 'Lantau Air', airlineIcao: 'LTX' } },
        {
          label: 'two',
          data: { ...data, actualOutUtc: '2026-12-02T08:00:00.000Z', airlineName: 'Nowhere Air' }
        },
        { label: 'three', data: { ...data, actualOutUtc: '2026-12-03T08:00:00.000Z' } }
      ])

      const flights = listFlights(db).sort((a, b) =>
        (a.actualOutUtc ?? '').localeCompare(b.actualOutUtc ?? '')
      )
      expect(flights.map((f) => f.airlineId)).toEqual([mine.id, null, null])
    })

    it('reads an old file with no airline columns as personal', () => {
      const rows = parseLogbook(
        'registration,aircraft_type,dep_icao,arr_icao,out_utc,in_utc\r\nB-HSL,A320,VHHH,RPLL,2026-12-01T08:00:00Z,2026-12-01T10:00:00Z\r\n',
        'csv'
      )

      expect(rows[0]).toMatchObject({ record: { airlineName: null, airlineIcao: null } })
    })

    it('drops an airline name too long to be one', () => {
      const rows = parseLogbook(
        JSON.stringify([
          {
            registration: 'B-HSL',
            icaoType: 'A320',
            depIcao: 'VHHH',
            arrIcao: 'RPLL',
            outUtc: '2026-12-01T08:00:00Z',
            inUtc: '2026-12-01T10:00:00Z',
            airlineName: 'x'.repeat(5000),
            airlineIcao: 'LTX'
          }
        ]),
        'json'
      )

      expect(rows[0]).toMatchObject({ record: { airlineName: null, airlineIcao: 'LTX' } })
    })
  })
})
