/**
 * Migration 0054 (drizzle/0054_landing_score.sql): `landing.score_json`, a nullable column, and the two landing `field_times` triggers
 * recreated to cover it. Run through the real `migrateDb`, against a database that was at 0053 and holds landings with the flight and
 * aircraft they hang off, as a real install does. The column is an ADD COLUMN, so no table is rebuilt and no foreign key is touched;
 * this checks that anyway.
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

const MIGRATION = 54
const AT = '2026-09-01T17:00:00.000Z'

/**
 * @param realDir The real migrations folder.
 * @param baselineDir Where to build the folder of the migrations before 0054.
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

const LANDING_SQL = `INSERT INTO landing (flight_id, seq, icao, touchdown_ts_utc, vertical_speed_ms, g_force, pitch_deg, bank_deg, heading_true_deg, indicated_airspeed_ms, ground_speed_ms, wind_speed_ms, wind_direction_deg, headwind_ms, crosswind_ms, crab_deg, touchdown_source, uuid, updated_at)
  VALUES (1, ?, 'EGCC', '${AT}', -1, 1.2, 1, 0, 90, 60, 60, 3, 90, 2, 1, 1, 'derived', ?, '${AT}')`

/** As the app captures one from 0054 on: with its score. */
const SCORED_LANDING_SQL = LANDING_SQL.replace('updated_at)', 'updated_at, score_json)').replace(
  `'${AT}')`,
  `'${AT}', '{}')`
)

describe('migration 0054: landing.score_json', () => {
  let dir: string
  let dbPath: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'winglog-landing-score-'))
    dbPath = join(dir, 'winglog.db')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** A database at 0053 with a completed flight and two landings on it. */
  function seedBaseline(): void {
    const baselineDir = join(dir, 'baseline')
    buildBaselineFolder(join(process.cwd(), 'drizzle'), baselineDir)
    const { sqlite, db } = createDb(dbPath)
    migrate(db, { migrationsFolder: baselineDir })
    sqlite
      .prepare(
        `INSERT INTO aircraft (id, registration, icao_type, created_at, uuid, updated_at) VALUES (1, 'G-OLD1', 'A320', '${AT}', 'ac-1', '${AT}')`
      )
      .run()
    sqlite
      .prepare(
        `INSERT INTO flight (id, aircraft_id, status, dep_icao, arr_icao, created_at, uuid, updated_at)
         VALUES (1, 1, 'completed', 'EGLL', 'EGCC', '${AT}', 'fl-1', '${AT}')`
      )
      .run()
    sqlite.prepare(LANDING_SQL).run(1, 'ld-1')
    sqlite.prepare(LANDING_SQL).run(2, 'ld-2')
    sqlite.close()
  }

  const migrated = (): ReturnType<typeof createDb>['sqlite'] => {
    migrateDb(dbPath, join(process.cwd(), 'drizzle'))
    return createDb(dbPath).sqlite
  }

  it('adds the column as null on every landing and leaves the landings and what they hang off as they were', () => {
    seedBaseline()
    const before = createDb(dbPath).sqlite
    const landings = before.prepare('SELECT * FROM landing ORDER BY id').all()
    before.close()

    const sqlite = migrated()

    expect(sqlite.prepare('SELECT * FROM landing ORDER BY id').all()).toEqual(
      landings.map((row) => ({ ...(row as object), score_json: null }))
    )
    expect(sqlite.prepare('SELECT count(*) AS n FROM flight').get()).toEqual({ n: 1 })
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
    sqlite.close()
  })

  it('stamps when a score was written, on an old landing and on a new one', () => {
    seedBaseline()
    const sqlite = migrated()

    sqlite
      .prepare(`UPDATE landing SET score_json = '{}', updated_at = '2027-01-01T00:00:00.000Z' WHERE id = 1`)
      .run()
    sqlite.prepare(SCORED_LANDING_SQL).run(3, 'ld-3')

    const times = (id: number): Record<string, string> =>
      JSON.parse(
        (sqlite.prepare('SELECT field_times AS t FROM landing WHERE id = ?').get(id) as { t: string }).t
      )
    expect(times(1).scoreJson).toBe('2027-01-01T00:00:00.000Z')
    expect(times(3).scoreJson).toBe(AT)
    sqlite.close()
  })

  it('does not run twice: a second launch changes nothing', () => {
    seedBaseline()
    migrated().close()
    const sqlite = migrated()
    expect(sqlite.prepare('SELECT count(*) AS n FROM landing').get()).toEqual({ n: 2 })
    sqlite.close()
  })
})
