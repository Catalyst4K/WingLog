/**
 * Migration 0050 (drizzle/0050_uuid_indexes.sql): a plain index on `uuid` in the four synced tables that have one (aircraft, flight,
 * flight_invoice, landing), so a sync row or a twin's track point finds its row without reading the whole table (winglog-backend's
 * docs/plans/flight-test-findings-2026-11-13.md, D2, step 4c). Run through the real `migrateDb`, against a database that was at 0049 and holds
 * rows in all four tables, with child rows FK'd to them and a uuid that repeats (other installs cannot be checked for one, which is why the
 * index is plain).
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

const MIGRATION = 50
const INDEXES = [
  ['aircraft', 'aircraft_uuid_idx'],
  ['flight', 'flight_uuid_idx'],
  ['flight_invoice', 'flight_invoice_uuid_idx'],
  ['landing', 'landing_uuid_idx']
] as const

/**
 * @param realDir The real migrations folder.
 * @param baselineDir Where to build the folder of the migrations before 0050.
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

describe('migration 0050: uuid indexes', () => {
  let dir: string
  let dbPath: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'winglog-uuid-indexes-'))
    dbPath = join(dir, 'winglog.db')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** A database at 0049: two aircraft, three flights (two sharing a uuid), a landing and an invoice on a flight, track points. */
  function seedBaseline(): void {
    const baselineDir = join(dir, 'baseline')
    buildBaselineFolder(join(process.cwd(), 'drizzle'), baselineDir)
    const { sqlite, db } = createDb(dbPath)
    migrate(db, { migrationsFolder: baselineDir })
    const aircraftRow = sqlite.prepare(
      `INSERT INTO aircraft (id, registration, icao_type, created_at, uuid, updated_at) VALUES (?, ?, 'A320', '2026-09-01T16:50:31.000Z', ?, '2026-09-01T16:50:31.000Z')`
    )
    aircraftRow.run(1, 'G-ONE', 'ac-1')
    aircraftRow.run(2, 'G-TWO', 'ac-2')
    const flightRow = sqlite.prepare(
      `INSERT INTO flight (id, aircraft_id, status, dep_icao, arr_icao, created_at, uuid, updated_at)
       VALUES (?, 1, 'completed', 'EGLL', 'EGCC', '2026-09-01T16:50:31.000Z', ?, '2026-09-01T16:50:31.000Z')`
    )
    flightRow.run(1, 'fl-1')
    flightRow.run(2, 'fl-2')
    // A repeated uuid: nothing forbids it on an install this was never checked on, and a unique index would have stopped the launch.
    flightRow.run(3, 'fl-2')
    sqlite
      .prepare(
        `INSERT INTO landing (flight_id, seq, icao, touchdown_ts_utc, vertical_speed_ms, g_force, pitch_deg, bank_deg, heading_true_deg, indicated_airspeed_ms, ground_speed_ms, wind_speed_ms, wind_direction_deg, headwind_ms, crosswind_ms, crab_deg, touchdown_source, uuid, updated_at)
         VALUES (1, 1, 'EGCC', '2026-09-01T17:00:00.000Z', -1, 1.2, 1, 0, 90, 60, 60, 3, 90, 2, 1, 1, 'derived', 'ld-1', '2026-09-01T17:00:00.000Z')`
      )
      .run()
    sqlite
      .prepare(
        `INSERT INTO flight_invoice (flight_id, service_group, receipt_id, issued_utc, icao, tail, source_html_path, receipt_json, uuid, updated_at)
         VALUES (1, 'fuel', 'R-1', '2026-09-01T16:00:00.000Z', 'EGLL', 'G-ONE', 'r.html', '{}', 'inv-1', '2026-09-01T16:00:00.000Z')`
      )
      .run()
    sqlite
      .prepare(
        `INSERT INTO track_point (flight_id, ts_utc, latitude, longitude, altitude_m, altitude_agl_m, indicated_airspeed_ms, ground_speed_ms, vertical_speed_ms, heading_true_deg, pitch_deg, bank_deg, phase, on_ground, fuel_kg)
         VALUES (1, '2026-09-01T16:59:00.000Z', 51.4, -0.4, 100, 90, 70, 70, -3, 270, 0, 0, 'descent', 0, 5000)`
      )
      .run()
    sqlite.close()
  }

  it('makes the four indexes, and every row, its child rows and the repeated uuid stay as they were', () => {
    seedBaseline()
    migrateDb(dbPath, join(process.cwd(), 'drizzle'))
    const { sqlite } = createDb(dbPath)
    for (const [table, name] of INDEXES) {
      const found = sqlite
        .prepare('SELECT name FROM sqlite_master WHERE type = ? AND tbl_name = ? AND name = ?')
        .get('index', table, name)
      expect(found, name).toEqual({ name })
    }
    expect(sqlite.prepare('SELECT id, uuid FROM flight ORDER BY id').all()).toEqual([
      { id: 1, uuid: 'fl-1' },
      { id: 2, uuid: 'fl-2' },
      { id: 3, uuid: 'fl-2' }
    ])
    expect(sqlite.prepare('SELECT count(*) AS n FROM aircraft').get()).toEqual({ n: 2 })
    expect(sqlite.prepare('SELECT count(*) AS n FROM landing').get()).toEqual({ n: 1 })
    expect(sqlite.prepare('SELECT count(*) AS n FROM flight_invoice').get()).toEqual({ n: 1 })
    expect(sqlite.prepare('SELECT count(*) AS n FROM track_point').get()).toEqual({ n: 1 })
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
    sqlite.close()
  })

  it('the lookup by uuid is a search on the index, not a scan of the table', () => {
    seedBaseline()
    migrateDb(dbPath, join(process.cwd(), 'drizzle'))
    const { sqlite } = createDb(dbPath)
    for (const [table, name] of INDEXES) {
      const plan = sqlite.prepare(`EXPLAIN QUERY PLAN SELECT id FROM ${table} WHERE uuid = ?`).all('x') as {
        detail: string
      }[]
      const detail = plan.map((row) => row.detail).join(' | ')
      expect(detail, table).toMatch(/SEARCH/)
      expect(detail, table).toContain(name)
      expect(detail, table).not.toMatch(/SCAN/)
    }
    sqlite.close()
  })

  it('does not run twice: a second launch changes nothing', () => {
    seedBaseline()
    migrateDb(dbPath, join(process.cwd(), 'drizzle'))
    migrateDb(dbPath, join(process.cwd(), 'drizzle'))
    const { sqlite } = createDb(dbPath)
    expect(sqlite.prepare('SELECT count(*) AS n FROM flight').get()).toEqual({ n: 3 })
    sqlite.close()
  })
})
