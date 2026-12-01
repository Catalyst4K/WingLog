/**
 * Migration 0049 (drizzle/0049_flight_go_arounds.sql): `flight.go_arounds_json`, a nullable column. Run through the real `migrateDb`, against a
 * database that was at 0048 and holds flights with the rows that hang off them (landing, track points), as a real install does. The column is an
 * ADD COLUMN, so no table is rebuilt and no foreign key is touched; this checks that anyway.
 */
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb } from './client'
import { migrateDb } from './migrate'

const MIGRATION = 49
const GO_AROUND = '[{"atUtc":"2026-09-01T16:55:00.000Z","kind":"approach","icao":"EGCC"}]'

/**
 * @param realDir The real migrations folder.
 * @param baselineDir Where to build the folder of the migrations before 0049.
 */
function buildBaselineFolder(realDir: string, baselineDir: string): void {
  mkdirSync(join(baselineDir, 'meta'), { recursive: true })
  const number = (name: string): number => Number(/(\d{4})_/.exec(name)?.[1])
  for (const file of readdirSync(realDir)) {
    if (file.endsWith('.sql') && number(file) < MIGRATION)
      copyFileSync(join(realDir, file), join(baselineDir, file))
  }
  const journal = JSON.parse(readFileSync(join(realDir, 'meta', '_journal.json'), 'utf-8')) as {
    entries: { tag: string }[]
  }
  journal.entries = journal.entries.filter((entry) => number(entry.tag) < MIGRATION)
  writeFileSync(join(baselineDir, 'meta', '_journal.json'), JSON.stringify(journal, null, 2))
}

const POINT_SQL = `INSERT INTO track_point (flight_id, ts_utc, latitude, longitude, altitude_m, altitude_agl_m, indicated_airspeed_ms, ground_speed_ms, vertical_speed_ms, heading_true_deg, pitch_deg, bank_deg, phase, on_ground, fuel_kg)
  VALUES (1, ?, 51.4, -0.4, 100, 90, 70, 70, -3, 270, 0, 0, ?, 0, 5000)`

describe('migration 0049: flight.go_arounds_json', () => {
  let dir: string
  let dbPath: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'winglog-go-arounds-'))
    dbPath = join(dir, 'winglog.db')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** A database at 0048 with a completed and an active flight, a landing and track points on the first. */
  function seedBaseline(): void {
    const baselineDir = join(dir, 'baseline')
    buildBaselineFolder(join(process.cwd(), 'drizzle'), baselineDir)
    const { sqlite, db } = createDb(dbPath)
    migrate(db, { migrationsFolder: baselineDir })
    sqlite
      .prepare(
        `INSERT INTO aircraft (id, registration, icao_type, created_at, uuid, updated_at) VALUES (1, 'G-OLD1', 'A320', '2026-09-01T16:50:31.000Z', 'ac-1', '2026-09-01T16:50:31.000Z')`
      )
      .run()
    const flightRow = sqlite.prepare(
      `INSERT INTO flight (id, aircraft_id, status, dep_icao, arr_icao, created_at, uuid, updated_at)
       VALUES (?, 1, ?, 'EGLL', 'EGCC', '2026-09-01T16:50:31.000Z', ?, '2026-09-01T16:50:31.000Z')`
    )
    flightRow.run(1, 'completed', 'fl-1')
    flightRow.run(2, 'active', 'fl-2')
    sqlite
      .prepare(
        `INSERT INTO landing (flight_id, seq, icao, touchdown_ts_utc, vertical_speed_ms, g_force, pitch_deg, bank_deg, heading_true_deg, indicated_airspeed_ms, ground_speed_ms, wind_speed_ms, wind_direction_deg, headwind_ms, crosswind_ms, crab_deg, touchdown_source, uuid, updated_at)
         VALUES (1, 1, 'EGCC', '2026-09-01T17:00:00.000Z', -1, 1.2, 1, 0, 90, 60, 60, 3, 90, 2, 1, 1, 'derived', 'ld-1', '2026-09-01T17:00:00.000Z')`
      )
      .run()
    const point = sqlite.prepare(POINT_SQL)
    point.run('2026-09-01T16:59:00.000Z', 'descent')
    point.run('2026-09-01T16:59:30.000Z', 'landing')
    sqlite.close()
  }

  it('adds the column as null on every existing flight and leaves the flights, the landing and the track points as they were', () => {
    seedBaseline()
    migrateDb(dbPath, join(process.cwd(), 'drizzle'))
    const { sqlite } = createDb(dbPath)
    expect(
      sqlite.prepare('SELECT id, status, dep_icao, go_arounds_json FROM flight ORDER BY id').all()
    ).toEqual([
      { id: 1, status: 'completed', dep_icao: 'EGLL', go_arounds_json: null },
      { id: 2, status: 'active', dep_icao: 'EGLL', go_arounds_json: null }
    ])
    expect(sqlite.prepare('SELECT count(*) AS n FROM landing').get()).toEqual({ n: 1 })
    expect(sqlite.prepare('SELECT phase FROM track_point ORDER BY id').all()).toEqual([
      { phase: 'descent' },
      { phase: 'landing' }
    ])
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
    sqlite.close()
  })

  it('a go-around can then be saved on an old flight, and Approach is a valid track point phase', () => {
    seedBaseline()
    migrateDb(dbPath, join(process.cwd(), 'drizzle'))
    const { sqlite } = createDb(dbPath)
    sqlite.prepare('UPDATE flight SET go_arounds_json = ? WHERE id = 1').run(GO_AROUND)
    sqlite.prepare(POINT_SQL).run('2026-09-01T16:58:00.000Z', 'approach')
    expect(sqlite.prepare('SELECT go_arounds_json FROM flight WHERE id = 1').get()).toEqual({
      go_arounds_json: GO_AROUND
    })
    sqlite.close()
  })

  it('does not run twice: a second launch changes nothing', () => {
    seedBaseline()
    migrateDb(dbPath, join(process.cwd(), 'drizzle'))
    migrateDb(dbPath, join(process.cwd(), 'drizzle'))
    const { sqlite } = createDb(dbPath)
    expect(sqlite.prepare('SELECT count(*) AS n FROM flight').get()).toEqual({ n: 2 })
    sqlite.close()
  })
})
