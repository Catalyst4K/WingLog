/**
 * The whole upgrade a released install makes: a database as 1.7.3 leaves it, with rows in the tables that hold a pilot's history, through the
 * real `migrateDb`. Every column it had must read the same afterwards, and every reference must still hold.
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
import { hasPendingMigrations, migrateDb } from './migrate'

const REAL_DIR = join(process.cwd(), 'drizzle')
const STAMP = '2026-10-05T09:30:00.123Z'
const LAST_SHARED = 40

/** 1.7.3's own last migration, which v2 replaced (0048 copes with both shapes). */
const SQL_0041_OF_1_7_3 = `ALTER TABLE \`navdata_procedure_leg\` ADD \`origin_ident\` text;--> statement-breakpoint
ALTER TABLE \`navdata_procedure_leg\` ADD \`origin_latitude\` real;--> statement-breakpoint
ALTER TABLE \`navdata_procedure_leg\` ADD \`origin_longitude\` real;`

type Journal = {
  entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[]
}
const number = (name: string): number => Number(/(\d{4})_/.exec(name)?.[1])

/** The migrations folder 1.7.3 shipped. */
function build173Folder(dir: string): void {
  mkdirSync(join(dir, 'meta'), { recursive: true })
  for (const file of readdirSync(REAL_DIR)) {
    if (file.endsWith('.sql') && number(file) <= LAST_SHARED)
      copyFileSync(join(REAL_DIR, file), join(dir, file))
  }
  writeFileSync(join(dir, '0041_lumpy_living_mummy.sql'), SQL_0041_OF_1_7_3)
  const journal = JSON.parse(readFileSync(join(REAL_DIR, 'meta', '_journal.json'), 'utf-8')) as Journal
  journal.entries = journal.entries.filter((entry) => number(entry.tag) <= LAST_SHARED)
  journal.entries.push({
    idx: 41,
    version: '6',
    when: 1793750000000,
    tag: '0041_lumpy_living_mummy',
    breakpoints: true
  })
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal, null, 2))
}

/** History as a pilot has it: flights flown, deleted and with no aircraft, landings, a track, a receipt, a routine and a setting. */
function seed(sqlite: Database.Database): void {
  sqlite.exec(`
    INSERT INTO aircraft (id, registration, icao_type, operator, created_at, uuid, updated_at)
      VALUES (1, 'G-TEST', 'A320', 'Test Air', '${STAMP}', 'ac-1', '${STAMP}'),
             (2, 'G-TWO', 'B738', NULL, '${STAMP}', 'ac-2', '${STAMP}');
    INSERT INTO flight (id, aircraft_id, status, dep_icao, arr_icao, created_at, uuid, updated_at, deleted_at, ofp_json)
      VALUES (1, 1, 'completed', 'EGLL', 'EGCC', '${STAMP}', 'fl-1', '${STAMP}', NULL, '{"a":1}'),
             (2, 1, 'completed', 'EGCC', 'EGLL', '${STAMP}', 'fl-2', '${STAMP}', '${STAMP}', NULL),
             (3, NULL, 'abandoned', 'EGLL', 'EGLL', '${STAMP}', 'fl-3', '${STAMP}', NULL, NULL);
    INSERT INTO landing (flight_id, seq, icao, touchdown_ts_utc, vertical_speed_ms, g_force, pitch_deg, bank_deg, heading_true_deg,
        indicated_airspeed_ms, ground_speed_ms, wind_speed_ms, wind_direction_deg, headwind_ms, crosswind_ms, crab_deg, touchdown_source,
        uuid, updated_at)
      VALUES (1, 1, 'EGCC', '${STAMP}', -1, 1.2, 1, 0, 90, 60, 60, 3, 90, 2, 1, 1, 'derived', 'ld-1', '${STAMP}'),
             (1, 2, 'EGCC', '${STAMP}', -2, 1.4, 2, 0, 90, 61, 61, 3, 90, 2, 1, 1, 'derived', 'ld-2', '${STAMP}');
    INSERT INTO track_point (flight_id, ts_utc, latitude, longitude, altitude_m, altitude_agl_m, indicated_airspeed_ms, ground_speed_ms,
        vertical_speed_ms, heading_true_deg, pitch_deg, bank_deg, phase, on_ground, fuel_kg, g_force, wind_speed_ms, wind_direction_deg,
        resume_segment, sim_rate)
      VALUES (1, '${STAMP}', 51.47, -0.45, 100, 0, 70, 70, 0, 270, 0, 0, 'climb', 0, 5000, 1, 0, 0, 0, 1);
    INSERT INTO flight_invoice (flight_id, service_group, receipt_id, issued_utc, icao, tail, source_html_path, receipt_json, uuid, updated_at)
      VALUES (1, 'fuel', 'R-1', '${STAMP}', 'EGLL', 'G-TEST', 'r.html', '{}', 'inv-1', '${STAMP}');
    INSERT INTO app_setting (key, value) VALUES ('weightUnit', 'kg');
  `)
}

const HISTORY = ['aircraft', 'flight', 'landing', 'track_point', 'flight_invoice', 'app_setting']

describe('the upgrade from 1.7.3', () => {
  let dir: string
  let dbPath: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'winglog-upgrade-'))
    dbPath = join(dir, 'winglog.db')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('keeps every row and value, and every reference', () => {
    const folder = join(dir, 'v173')
    build173Folder(folder)
    const before = createDb(dbPath)
    migrate(before.db, { migrationsFolder: folder })
    seed(before.sqlite)
    const read = (sqlite: Database.Database, table: string, columns: string[]): unknown[] =>
      sqlite.prepare(`SELECT ${columns.join(', ')} FROM ${table} ORDER BY rowid`).all()
    const old = HISTORY.map((table) => {
      const columns = before.sqlite
        .prepare('SELECT name FROM pragma_table_info(?)')
        .all(table)
        .map((c) => `"${(c as { name: string }).name}"`)
      return { table, columns, rows: read(before.sqlite, table, columns) }
    })
    before.sqlite.close()
    expect(hasPendingMigrations(dbPath, REAL_DIR)).toBe(true)

    migrateDb(dbPath, REAL_DIR)

    const after = createDb(dbPath)
    for (const { table, columns, rows } of old) {
      expect(rows.length, table).toBeGreaterThan(0)
      expect(read(after.sqlite, table, columns), table).toEqual(rows)
    }
    expect(after.sqlite.pragma('foreign_key_check')).toEqual([])
    expect(after.sqlite.pragma('integrity_check', { simple: true })).toBe('ok')
    after.sqlite.close()
    expect(hasPendingMigrations(dbPath, REAL_DIR)).toBe(false)
  })

  it('says an update is waiting for a database it cannot read the history of', () => {
    createDb(dbPath).sqlite.close()
    expect(hasPendingMigrations(dbPath, REAL_DIR)).toBe(true)
  })
})
