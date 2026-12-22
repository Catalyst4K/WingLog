/**
 * Migrations 0052 and 0053 (drizzle/0052_virtual_airline.sql, 0053_virtual_airline_sync.sql; winglog-backend's docs/plans/virtual-airline.md,
 * step 1): two new tables, an `airline_id` on `aircraft` and `flight`, and the triggers. Run through the real `migrateDb` over a v2 database
 * at 0051 that holds made-up aircraft, flights and rows FK'd to them, and over an empty one, since the migrations must neither rewrite the two
 * big tables (drizzle-kit writes ALTER TABLE ADD COLUMN, not a recreation, which would also drop their triggers) nor lose a row.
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
import type Database from 'better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb } from './client'
import { migrateDb } from './migrate'

const REAL_DIR = join(process.cwd(), 'drizzle')
const STAMP = '2026-10-05T09:30:00.123Z'
const OLD = '2026-09-01 16:50:31'
const LAST_BEFORE = 51

type Journal = { entries: { idx: number; when: number; tag: string }[] }
const number = (name: string): number => Number(/(\d{4})_/.exec(name)?.[1])

/** A migrations folder holding the real migrations up to `last`. */
function buildFolder(dir: string, last: number): void {
  mkdirSync(join(dir, 'meta'), { recursive: true })
  for (const file of readdirSync(REAL_DIR)) {
    if (file.endsWith('.sql') && number(file) <= last) copyFileSync(join(REAL_DIR, file), join(dir, file))
  }
  const journal = JSON.parse(readFileSync(join(REAL_DIR, 'meta', '_journal.json'), 'utf-8')) as Journal
  journal.entries = journal.entries.filter((entry) => number(entry.tag) <= last)
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal, null, 2))
}

/** Two aircraft, two flights (one deleted), a landing and a receipt: the rows that point at the two big tables and would stop a table being dropped. */
function seed(sqlite: Database.Database): void {
  sqlite.exec(`
    INSERT INTO aircraft (id, registration, icao_type, operator, created_at, uuid, updated_at)
      VALUES (1, 'G-TEST', 'A320', 'Test Air', '${OLD}', 'ac-1', '${STAMP}'),
             (2, 'G-TWO', 'B738', NULL, '${OLD}', 'ac-2', '${STAMP}');
    INSERT INTO flight (id, aircraft_id, status, dep_icao, arr_icao, created_at, uuid, updated_at, deleted_at)
      VALUES (1, 1, 'completed', 'EGLL', 'EGCC', '${OLD}', 'fl-1', '${STAMP}', NULL),
             (2, 1, 'completed', 'EGCC', 'EGLL', '${OLD}', 'fl-2', '${STAMP}', '${STAMP}');
    INSERT INTO landing (flight_id, seq, icao, touchdown_ts_utc, vertical_speed_ms, g_force, pitch_deg, bank_deg, heading_true_deg,
        indicated_airspeed_ms, ground_speed_ms, wind_speed_ms, wind_direction_deg, headwind_ms, crosswind_ms, crab_deg, touchdown_source,
        uuid, updated_at)
      VALUES (1, 1, 'EGCC', '${STAMP}', -1, 1.2, 1, 0, 90, 60, 60, 3, 90, 2, 1, 1, 'derived', 'ld-1', '${STAMP}');
    INSERT INTO flight_invoice (flight_id, service_group, receipt_id, issued_utc, icao, tail, source_html_path, receipt_json, uuid, updated_at)
      VALUES (1, 'fuel', 'R-1', '${STAMP}', 'EGLL', 'G-TEST', 'r.html', '{}', 'inv-1', '${STAMP}');
  `)
}

describe('migrations 0052 and 0053: airlines and scheduled flights', () => {
  let dir: string
  let dbPath: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'winglog-virtual-airline-'))
    dbPath = join(dir, 'winglog.db')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const open = (): Database.Database => createDb(dbPath).sqlite

  /** A database as a v2 install is at 0051, with its rows. */
  function baseline(): void {
    const folder = join(dir, 'baseline')
    buildFolder(folder, LAST_BEFORE)
    const { sqlite, db } = createDb(dbPath)
    migrate(db, { migrationsFolder: folder })
    seed(sqlite)
    sqlite.close()
  }

  /** Every row of the tables the migration touches, for comparing before and after, without the new column. */
  const snapshot = (sqlite: Database.Database): unknown[] =>
    ['aircraft', 'flight', 'landing', 'flight_invoice', 'sync_change'].map((table) => {
      const columns = (sqlite.pragma(`table_info(${table})`) as { name: string }[])
        .map((column) => column.name)
        .filter((name) => name !== 'airline_id' && name !== 'score_json')
      return sqlite.prepare(`SELECT ${columns.join(', ')} FROM ${table} ORDER BY 1`).all()
    })

  const names = (sqlite: Database.Database, type: string, like: string): string[] =>
    (
      sqlite
        .prepare('SELECT name FROM sqlite_master WHERE type = ? AND name LIKE ? ORDER BY name')
        .all(type, like) as { name: string }[]
    ).map((row) => row.name)

  it('keeps every row of a v2 database exactly as it was, adds empty airline columns, and breaks no reference', () => {
    baseline()
    const before = open()
    const was = snapshot(before)
    before.close()

    migrateDb(dbPath, REAL_DIR)

    const after = open()
    expect(snapshot(after)).toEqual(was)
    expect(after.prepare('SELECT COUNT(*) AS n FROM aircraft WHERE airline_id IS NOT NULL').get()).toEqual({
      n: 0
    })
    expect(after.prepare('SELECT COUNT(*) AS n FROM flight WHERE airline_id IS NOT NULL').get()).toEqual({
      n: 0
    })
    expect(after.prepare('SELECT COUNT(*) AS n FROM airline').get()).toEqual({ n: 0 })
    expect(after.prepare('SELECT COUNT(*) AS n FROM scheduled_flight').get()).toEqual({ n: 0 })
    expect(after.pragma('foreign_key_check')).toEqual([])
    after.close()
  })

  it('does not rewrite the aircraft and flight tables, so the triggers they already had stay', () => {
    baseline()
    const before = open()
    const triggersBefore = names(before, 'trigger', 'sync_change_%')
    before.close()

    migrateDb(dbPath, REAL_DIR)

    const after = open()
    for (const table of ['aircraft', 'flight']) {
      const row = after
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table) as {
        sql: string
      }
      expect(row.sql).toContain('`airline_id` integer')
      expect(row.sql).toContain('REFERENCES airline(id)')
    }
    expect(names(after, 'trigger', 'sync_change_%')).toEqual(
      [
        ...triggersBefore,
        ...['airline', 'scheduled_flight'].flatMap((table) =>
          ['insert', 'update', 'delete'].map((kind) => `sync_change_${table}_${kind}`)
        )
      ].sort()
    )
    expect(names(after, 'trigger', 'field_times_%')).toEqual([
      'field_times_aircraft_insert',
      'field_times_aircraft_update',
      'field_times_flight_insert',
      'field_times_flight_update',
      'field_times_landing_insert',
      'field_times_landing_update',
      'field_times_scheduled_flight_insert',
      'field_times_scheduled_flight_update'
    ])
    after.close()
  })

  it('times the airline after the migration, on a database that had rows before it', () => {
    baseline()
    migrateDb(dbPath, REAL_DIR)

    const sqlite = open()
    sqlite
      .prepare("INSERT INTO airline (uuid, name, created_at, updated_at) VALUES ('al-1', 'Lantau Air', ?, ?)")
      .run(STAMP, STAMP)
    sqlite
      .prepare('UPDATE aircraft SET airline_id = 1, updated_at = ? WHERE id = 1')
      .run('2026-12-20T09:00:00.000Z')

    const row = sqlite.prepare('SELECT field_times FROM aircraft WHERE id = 1').get() as {
      field_times: string
    }
    expect(JSON.parse(row.field_times)).toMatchObject({
      airlineId: '2026-12-20T09:00:00.000Z',
      registration: STAMP
    })
    expect(sqlite.prepare("SELECT uuid FROM sync_change WHERE table_name = 'airline'").all()).toEqual([
      { uuid: 'al-1' }
    ])
    sqlite.close()
  })

  it('keeps a reference to an airline that does not exist out of aircraft, flights and scheduled flights', () => {
    migrateDb(dbPath, REAL_DIR)

    const sqlite = open()
    seed(sqlite)

    expect(() => sqlite.prepare('UPDATE aircraft SET airline_id = 999 WHERE id = 1').run()).toThrow(
      /FOREIGN KEY/
    )
    expect(() => sqlite.prepare('UPDATE flight SET airline_id = 999 WHERE id = 1').run()).toThrow(
      /FOREIGN KEY/
    )
    expect(() =>
      sqlite
        .prepare(
          "INSERT INTO scheduled_flight (uuid, aircraft_id, dep_icao, arr_icao, scheduled_out_utc, created_at, updated_at) VALUES ('s-1', 999, 'VHHH', 'RPLL', ?, ?, ?)"
        )
        .run(STAMP, STAMP, STAMP)
    ).toThrow(/FOREIGN KEY/)
    sqlite.close()
  })

  it('migrates an empty database to the same shape', () => {
    migrateDb(dbPath, REAL_DIR)

    const sqlite = open()
    expect(names(sqlite, 'table', 'airline')).toEqual(['airline'])
    expect(names(sqlite, 'table', 'scheduled_flight')).toEqual(['scheduled_flight'])
    expect(names(sqlite, 'trigger', 'sync_change_airline_%')).toHaveLength(3)
    expect(names(sqlite, 'trigger', 'sync_change_scheduled_flight_%')).toHaveLength(3)
    sqlite.close()
  })

  it('is dated after every migration before it, so a database that has the earlier ones runs these', () => {
    const journal = JSON.parse(readFileSync(join(REAL_DIR, 'meta', '_journal.json'), 'utf-8')) as Journal
    const whens = journal.entries.map((entry) => entry.when)

    expect(whens).toEqual([...whens].sort((a, b) => a - b))
    expect(journal.entries.slice(52, 54).map((entry) => entry.tag)).toEqual([
      '0052_virtual_airline',
      '0053_virtual_airline_sync'
    ])
  })
})
