/**
 * v2-merge.md R8: a second computer adds aircraft of its own, before or after it has paired, and they reach the sim PC. The same
 * registration on both is one aircraft, and a bare new copy does not blank what the sim PC holds. Two real databases and the link's own
 * client and lookups.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAircraft, listAircraft, updateAircraft } from '../db/aircraft-repo'
import { createDb, type WingLogDb } from '../db/client'
import { ownEpoch } from '../db/sync-change-repo'
import { LanSyncClient } from '../host-link/lan-sync-client'
import { twinSyncDeviceQueries, twinSyncQueries } from '../lan/twin-sync'
import { runCursorSync } from './cursor-sync'

interface Computer {
  db: WingLogDb
  dbPath: string
  dir: string
}

const SESSION = { email: 'pilot@example.com', token: 'test-token' }
/** The device id the sim PC has given the second computer. */
const TWIN = 1
const SIM_PC_DETAILS = {
  simbriefAirframeId: '100000_1700000000000',
  operatorIcao: 'BAW',
  currentIcao: 'EGLL'
}
const BARE = { registration: 'G-TEST', icaoType: 'A35K' }

function newComputer(): Computer {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  const dir = mkdtempSync(join(tmpdir(), 'winglog-second-aircraft-'))
  return { db, dir, dbPath: join(dir, 'winglog.db') }
}

/** Sets the clock every write is stamped from. */
function at(time: string): void {
  vi.setSystemTime(new Date(time))
}

/** One sync of the second computer with the sim PC, over the same client and lookups the link uses. */
async function syncOverLink(second: Computer, simPc: Computer): Promise<void> {
  const open = twinSyncQueries(simPc.db)
  const forDevice = twinSyncDeviceQueries(simPc.db, simPc.dbPath)
  const client = new LanSyncClient(
    async (name, ...args) => (name in forDevice ? forDevice[name](TWIN, ...args) : open[name](...args)),
    () => ownEpoch(second.db)
  )
  await runCursorSync(second.db, client, SESSION, second.dbPath, 'host')
}

const registrations = (computer: Computer): string[] =>
  listAircraft(computer.db)
    .map((a) => a.registration)
    .sort()

describe('an aircraft added on a second computer', () => {
  let simPc: Computer
  let second: Computer

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    simPc = newComputer()
    second = newComputer()
    at('2026-12-01T10:00:00Z')
    const onSimPc = createAircraft(simPc.db, BARE)
    updateAircraft(simPc.db, { ...BARE, ...SIM_PC_DETAILS, id: onSimPc.id })
  })

  afterEach(() => {
    vi.useRealTimers()
    rmSync(simPc.dir, { recursive: true, force: true })
    rmSync(second.dir, { recursive: true, force: true })
  })

  it('before pairing reaches the sim PC at the first sync', async () => {
    at('2026-12-02T10:00:00Z')
    createAircraft(second.db, { registration: 'G-MACA', icaoType: 'A320' })

    at('2026-12-03T10:00:00Z')
    await syncOverLink(second, simPc)

    expect(registrations(simPc)).toEqual(['G-MACA', 'G-TEST'])
    expect(registrations(second)).toEqual(['G-MACA', 'G-TEST'])
  })

  it('after pairing reaches the sim PC at the next sync', async () => {
    at('2026-12-02T10:00:00Z')
    await syncOverLink(second, simPc)
    at('2026-12-03T10:00:00Z')
    createAircraft(second.db, { registration: 'G-MACA', icaoType: 'A320' })
    await syncOverLink(second, simPc)

    expect(registrations(simPc)).toEqual(['G-MACA', 'G-TEST'])
  })

  it('with a registration the sim PC has is one aircraft, which keeps what the sim PC knew', async () => {
    // Later than anything on the sim PC, and filled only where the pilot filled it in.
    at('2026-12-02T10:00:00Z')
    createAircraft(second.db, { ...BARE, operator: 'British Airways' })

    at('2026-12-03T10:00:00Z')
    await syncOverLink(second, simPc)
    await syncOverLink(second, simPc)

    for (const computer of [simPc, second]) {
      expect(listAircraft(computer.db)).toHaveLength(1)
      expect(listAircraft(computer.db)[0]).toMatchObject({ ...SIM_PC_DETAILS, operator: 'British Airways' })
    }
  })
})
