/**
 * v2-merge.md R8: a second computer adds aircraft of its own, before or after it has paired, and they reach the sim PC. The same
 * registration on both is one aircraft, and a bare new copy does not blank what the sim PC holds. Two real databases and the link's own
 * client and lookups.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { NewAircraft } from '@shared/ipc'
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
/** What Look up and Save send: a SimBrief type with no airframe, and the real operator. */
const LOOKED_UP = { ...BARE, simbriefType: 'A35K', operator: 'Looked Up Air' }
/** As the second computer's New aircraft adds one (fleet-handlers.ts). */
const addOnSecond = (computer: Computer, input: NewAircraft) =>
  createAircraft(computer.db, input, { fillsGapsOnly: true })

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
    addOnSecond(second, { registration: 'G-MACA', icaoType: 'A320' })

    at('2026-12-03T10:00:00Z')
    await syncOverLink(second, simPc)

    expect(registrations(simPc)).toEqual(['G-MACA', 'G-TEST'])
    expect(registrations(second)).toEqual(['G-MACA', 'G-TEST'])
  })

  it('after pairing reaches the sim PC at the next sync', async () => {
    at('2026-12-02T10:00:00Z')
    await syncOverLink(second, simPc)
    at('2026-12-03T10:00:00Z')
    addOnSecond(second, { registration: 'G-MACA', icaoType: 'A320' })
    await syncOverLink(second, simPc)

    expect(registrations(simPc)).toEqual(['G-MACA', 'G-TEST'])
  })

  it.each([
    ['as typed', LOOKED_UP],
    ['in other letters', { ...LOOKED_UP, registration: 'g-test' }]
  ])(
    'with a registration the sim PC has (%s) is one aircraft, which keeps what the sim PC knew',
    async (_name, input) => {
      // Later than anything on the sim PC: the airframe group it brings has a type and no airframe id.
      at('2026-12-02T10:00:00Z')
      addOnSecond(second, input)

      at('2026-12-03T10:00:00Z')
      await syncOverLink(second, simPc)
      await syncOverLink(second, simPc)

      expect(listAircraft(simPc.db)).toHaveLength(1)
      expect(listAircraft(second.db)).toHaveLength(1)
      // The operator was empty on the sim PC, so the second computer's fills it.
      for (const computer of [simPc, second]) {
        expect(listAircraft(computer.db)[0]).toMatchObject({ ...SIM_PC_DETAILS, operator: 'Looked Up Air' })
      }
    }
  )

  it('by a paired computer before the sim PC’s own copy has reached it does not erase that copy', async () => {
    at('2026-12-02T10:00:00Z')
    await syncOverLink(second, simPc)
    const late = { registration: 'G-NEWW', icaoType: 'A35K' }
    const onSimPc = createAircraft(simPc.db, late)
    updateAircraft(simPc.db, { ...late, ...SIM_PC_DETAILS, id: onSimPc.id })

    at('2026-12-03T10:00:00Z')
    addOnSecond(second, { ...late, simbriefType: 'A35K' })
    await syncOverLink(second, simPc)
    await syncOverLink(second, simPc)

    for (const computer of [simPc, second]) {
      expect(listAircraft(computer.db).find((a) => a.registration === 'G-NEWW')).toMatchObject(SIM_PC_DETAILS)
    }
  })
})
