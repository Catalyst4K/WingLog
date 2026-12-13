/**
 * Migration 0051 (drizzle/0051_field_times.sql): the `field_times` columns, what existing rows are given, and the triggers. Run through the real
 * `migrateDb` on the three databases that reach it: a fresh one, a v2 development one at 0050 and a 1.7.x one (1.7.2 and 1.7.3 end at their own
 * 0041, see migrate-fd-navaid.test.ts), the last two holding child rows FK'd to the rows the migration rewrites.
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
const OLD_ISO = '2026-09-01T16:50:31.000Z'
const RELEASE_1_7 = { idx: 41, when: 1793750000000, tag: '0041_lumpy_living_mummy' }

type Journal = { entries: { idx: number; when: number; tag: string }[] }
const number = (name: string): number => Number(/(\d{4})_/.exec(name)?.[1])

/** A migrations folder holding the real migrations up to `last`, plus 1.7's own 0041 when the database is to be a 1.7.x one. */
function buildFolder(dir: string, last: number, release17: boolean): void {
  mkdirSync(join(dir, 'meta'), { recursive: true })
  for (const file of readdirSync(REAL_DIR)) {
    if (file.endsWith('.sql') && number(file) <= last) copyFileSync(join(REAL_DIR, file), join(dir, file))
  }
  const journal = JSON.parse(readFileSync(join(REAL_DIR, 'meta', '_journal.json'), 'utf-8')) as Journal
  journal.entries = journal.entries.filter((entry) => number(entry.tag) <= last)
  if (release17) {
    const columns = ['origin_ident` text', 'origin_latitude` real', 'origin_longitude` real']
    const sql = columns.map((column) => `ALTER TABLE \`navdata_procedure_leg\` ADD \`${column};`)
    writeFileSync(join(dir, `${RELEASE_1_7.tag}.sql`), sql.join('--> statement-breakpoint\n'))
    journal.entries.push(RELEASE_1_7)
  }
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal, null, 2))
}

/** An aircraft, two flights (one deleted), a landing and a receipt. A 1.7.x database may still hold the old form of time on the aircraft. */
function seed(sqlite: Database.Database, aircraftTime = STAMP): void {
  sqlite.exec(`
    INSERT INTO aircraft (id, registration, icao_type, operator, created_at, uuid, updated_at)
      VALUES (1, 'G-TEST', 'A320', 'Test Air', '${OLD}', 'ac-1', '${aircraftTime}');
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

describe('migration 0051: a time per field', () => {
  let dir: string
  let dbPath: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'winglog-field-times-'))
    dbPath = join(dir, 'winglog.db')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const open = (): Database.Database => createDb(dbPath).sqlite
  const fieldTimes = (sqlite: Database.Database, table: string, uuid: string): unknown => {
    const row = sqlite.prepare(`SELECT field_times FROM ${table} WHERE uuid = ?`).get(uuid) as {
      field_times: string | null
    }
    return JSON.parse(row.field_times ?? 'null')
  }
  const rows = (sqlite: Database.Database): unknown[] =>
    ['aircraft', 'flight', 'landing', 'flight_invoice'].map((table) =>
      sqlite.prepare(`SELECT id, uuid, deleted_at FROM ${table} ORDER BY id`).all()
    )

  function baseline(last: number, release17: boolean): void {
    const folder = join(dir, 'baseline')
    buildFolder(folder, last, release17)
    const { sqlite, db } = createDb(dbPath)
    migrate(db, { migrationsFolder: folder })
    seed(sqlite, release17 ? OLD : STAMP)
    sqlite.close()
  }

  it.each([
    ['a v2 database at 0050', 50, false, STAMP],
    ['a 1.7.x database', 40, true, OLD_ISO]
  ])(
    'times each filled field of %s with its row’s time, and keeps every row',
    (_name, last, release17, time) => {
      baseline(last, release17)
      const before = open()
      const rowsBefore = rows(before)
      before.close()

      migrateDb(dbPath, REAL_DIR)

      const after = open()
      expect(fieldTimes(after, 'aircraft', 'ac-1')).toEqual({
        registration: time,
        icaoType: time,
        operator: time
      })
      const flight = {
        aircraftId: STAMP,
        status: STAMP,
        depIcao: STAMP,
        arrIcao: STAMP
      }
      expect(fieldTimes(after, 'flight', 'fl-1')).toMatchObject(flight)
      expect(fieldTimes(after, 'flight', 'fl-1')).not.toHaveProperty('deletedAt')
      expect(fieldTimes(after, 'flight', 'fl-1')).not.toHaveProperty('ofp')
      expect(fieldTimes(after, 'flight', 'fl-2')).toMatchObject({ ...flight, deletedAt: STAMP })
      expect(fieldTimes(after, 'landing', 'ld-1')).toMatchObject({ icao: STAMP, verticalSpeedMs: STAMP })
      expect(fieldTimes(after, 'landing', 'ld-1')).not.toHaveProperty('runway')
      expect(rows(after)).toEqual(rowsBefore)
      expect(after.pragma('foreign_key_check')).toEqual([])
      after.close()
    }
  )

  it('leaves updated_at and the sync counters alone, so nothing is sent again', () => {
    baseline(50, false)
    const state = (sqlite: Database.Database): unknown[] => [
      sqlite.prepare('SELECT uuid, seq FROM sync_change ORDER BY seq').all(),
      sqlite.prepare('SELECT uuid, updated_at FROM flight ORDER BY uuid').all(),
      sqlite.prepare('SELECT uuid, updated_at FROM aircraft').all()
    ]
    const before = open()
    const was = state(before)
    before.close()

    migrateDb(dbPath, REAL_DIR)

    const after = open()
    expect(state(after)).toEqual(was)
    after.close()
  })

  it('migrates an empty database, and then times what is written', () => {
    migrateDb(dbPath, REAL_DIR)

    const sqlite = open()
    seed(sqlite)

    expect(fieldTimes(sqlite, 'aircraft', 'ac-1')).toEqual({
      registration: STAMP,
      icaoType: STAMP,
      operator: STAMP
    })
    sqlite.close()
  })
})
