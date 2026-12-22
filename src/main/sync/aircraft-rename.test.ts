/**
 * v2-merge.md R10: two computers each add the same aircraft, sync matches the two copies by registration, and one of them is then renamed.
 * The rename has to reach the other copy, or the old registration's next aircraft is taken for this one. Two real databases and the link's
 * own client and lookups.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAircraft, deleteAircraft, listAircraft, updateAircraft } from '../db/aircraft-repo'
import { mergeEmptyAircraft } from '../db/aircraft-merge-repo'
import { createDb, type WingLogDb } from '../db/client'
import { createFlight, listFlights } from '../db/flight-repo'
import { ownEpoch } from '../db/sync-change-repo'
import { LanSyncClient } from '../host-link/lan-sync-client'
import { twinSyncDeviceQueries, twinSyncQueries } from '../lan/twin-sync'
import { runCursorSync } from './cursor-sync'
import { FakeCloud } from './fake-cloud'

interface Computer {
  db: WingLogDb
  dbPath: string
  dir: string
}

const SESSION = { email: 'pilot@example.com', token: 'test-token' }
/** The device id the sim PC has given the second computer. */
const TWIN = 1

function newComputer(): Computer {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  const dir = mkdtempSync(join(tmpdir(), 'winglog-rename-'))
  return { db, dir, dbPath: join(dir, 'winglog.db') }
}

/** Sets the clock every write is stamped from. */
function at(time: string): void {
  vi.setSystemTime(new Date(time))
}

/** One sync of the second computer with the sim PC. */
async function syncOverLink(second: Computer, simPc: Computer): Promise<void> {
  const open = twinSyncQueries(simPc.db)
  const forDevice = twinSyncDeviceQueries(simPc.db, simPc.dbPath)
  const client = new LanSyncClient(
    async (name, ...args) => (name in forDevice ? forDevice[name](TWIN, ...args) : open[name](...args)),
    () => ownEpoch(second.db)
  )
  await runCursorSync(second.db, client, SESSION, second.dbPath, 'host')
}

/** Two syncs, a minute apart: what one brings, the next answers. */
async function settle(second: Computer, simPc: Computer, day: string): Promise<void> {
  for (const minute of ['00', '01']) {
    at(`${day}T12:${minute}:00Z`)
    await syncOverLink(second, simPc)
  }
}

const registrations = (computer: Computer): string[] =>
  listAircraft(computer.db)
    .map((a) => a.registration)
    .sort()

/** Renames the aircraft that has a registration, as Fleet's edit does. */
function rename(computer: Computer, from: string, to: string): void {
  const found = listAircraft(computer.db).find((a) => a.registration === from)!
  updateAircraft(computer.db, { id: found.id, registration: to, icaoType: found.icaoType })
}

/** Edits something else on an aircraft. */
function setOperator(computer: Computer, registration: string, operator: string): void {
  const found = listAircraft(computer.db).find((a) => a.registration === registration)!
  updateAircraft(computer.db, { id: found.id, registration, icaoType: found.icaoType, operator })
}

describe('renaming an aircraft that both computers added (v2-merge.md R10)', () => {
  let simPc: Computer
  let second: Computer

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    simPc = newComputer()
    second = newComputer()
    at('2026-12-01T10:00:00Z')
    createAircraft(simPc.db, { registration: 'G-TEST', icaoType: 'A35K' })
    createAircraft(second.db, { registration: 'G-TEST', icaoType: 'A35K' })
    await settle(second, simPc, '2026-12-02')
  })

  afterEach(() => {
    vi.useRealTimers()
    rmSync(simPc.dir, { recursive: true, force: true })
    rmSync(second.dir, { recursive: true, force: true })
  })

  it.each(['the second computer', 'the sim PC'])('made on %s reaches the other', async (where) => {
    at('2026-12-03T10:00:00Z')
    rename(where === 'the sim PC' ? simPc : second, 'G-TEST', 'G-NEWW')

    await settle(second, simPc, '2026-12-04')

    expect(registrations(simPc)).toEqual(['G-NEWW'])
    expect(registrations(second)).toEqual(['G-NEWW'])
  })

  it.each(['the second computer', 'the sim PC'])(
    'on %s reaches the other when its clock is years slow',
    async (where) => {
      at('2020-01-01T10:00:00Z')
      rename(where === 'the sim PC' ? simPc : second, 'G-TEST', 'G-NEWW')

      await settle(second, simPc, '2026-12-04')

      expect(registrations(simPc)).toEqual(['G-NEWW'])
      expect(registrations(second)).toEqual(['G-NEWW'])
    }
  )

  it('crosses again when it is renamed back', async () => {
    at('2026-12-03T10:00:00Z')
    rename(second, 'G-TEST', 'G-NEWW')
    await settle(second, simPc, '2026-12-04')
    at('2026-12-05T10:00:00Z')
    rename(second, 'G-NEWW', 'G-TEST')
    await settle(second, simPc, '2026-12-06')

    expect(registrations(simPc)).toEqual(['G-TEST'])
    expect(registrations(second)).toEqual(['G-TEST'])
  })

  it.each(['the second computer', 'the sim PC'])(
    'renamed on %s and renamed back on the other, before the answer is heard, ends renamed back',
    async (where) => {
      const [first, other] = where === 'the sim PC' ? [simPc, second] : [second, simPc]
      at('2026-12-03T10:00:00Z')
      rename(first, 'G-TEST', 'G-OOPS')
      // One sync takes the rename across, whichever side made it; what the other answers has not been heard yet.
      await syncOverLink(second, simPc)
      at('2026-12-03T11:00:00Z')
      rename(other, 'G-OOPS', 'G-TEST')

      await settle(second, simPc, '2026-12-04')

      expect(registrations(simPc)).toEqual(['G-TEST'])
      expect(registrations(second)).toEqual(['G-TEST'])
    }
  )

  it('on both computers ends with the later name on both', async () => {
    at('2026-12-03T10:00:00Z')
    rename(simPc, 'G-TEST', 'G-FIRS')
    at('2026-12-03T11:00:00Z')
    rename(second, 'G-TEST', 'G-LAST')

    await settle(second, simPc, '2026-12-04')

    expect(registrations(simPc)).toEqual(['G-LAST'])
    expect(registrations(second)).toEqual(['G-LAST'])
  })

  it.each([
    ['', false],
    [', and the renamed one edited after that', true]
  ])('leaves a new aircraft with the old registration its own%s', async (_name, isEditedAfter) => {
    at('2026-12-03T10:00:00Z')
    rename(second, 'G-TEST', 'G-NEWW')
    at('2026-12-03T11:00:00Z')
    createAircraft(second.db, { registration: 'G-TEST', icaoType: 'B738' })
    at('2026-12-03T12:00:00Z')
    if (isEditedAfter) setOperator(second, 'G-NEWW', 'Later Edit Air')

    await settle(second, simPc, '2026-12-04')

    for (const computer of [simPc, second]) {
      const fleet = listAircraft(computer.db).map((a) => [a.registration, a.icaoType])
      expect(fleet.sort()).toEqual([
        ['G-NEWW', 'A35K'],
        ['G-TEST', 'B738']
      ])
    }
  })
})

describe('renaming a shared aircraft through the cloud, and undoing it (v2-merge.md R10)', () => {
  let cloud: FakeCloud
  let computers: Computer[]
  let simPc: Computer
  let second: Computer
  let laptop: Computer

  /** One sync of one computer with the cloud. */
  async function syncCloud(computer: Computer): Promise<void> {
    await runCursorSync(computer.db, cloud, SESSION, computer.dbPath, 'cloud')
  }

  /** Enough rounds for every computer to have heard every answer. */
  async function level(day: string, ...among: Computer[]): Promise<void> {
    for (let round = 0; round < 3; round++) {
      for (const [index, computer] of among.entries()) {
        at(`${day}T12:0${round}:0${index}Z`)
        await syncCloud(computer)
      }
    }
  }

  const fleet = (computer: Computer): string[] =>
    listAircraft(computer.db)
      .map((a) => `${a.registration}/${a.icaoType}`)
      .sort()

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    cloud = new FakeCloud()
    computers = [newComputer(), newComputer(), newComputer()]
    ;[simPc, second, laptop] = computers
    at('2026-12-01T10:00:00Z')
    for (const computer of computers)
      createAircraft(computer.db, { registration: 'G-TEST', icaoType: 'A35K' })
    await level('2026-12-02', simPc, second, laptop)
  })

  afterEach(() => {
    vi.useRealTimers()
    for (const computer of computers) rmSync(computer.dir, { recursive: true, force: true })
  })

  it('keeps the later of two renames when the earlier one comes back from another computer', async () => {
    at('2026-12-03T10:00:00Z')
    rename(simPc, 'G-TEST', 'G-FIRS')
    await syncCloud(simPc)
    at('2026-12-03T10:05:00Z')
    rename(simPc, 'G-FIRS', 'G-LAST')
    at('2026-12-03T10:06:00Z')
    await syncCloud(second)

    await level('2026-12-04', simPc, second, laptop)

    for (const computer of computers) expect(fleet(computer)).toEqual(['G-LAST/A35K'])
  })

  it('leaves an undone rename undone', async () => {
    at('2026-12-03T10:00:00Z')
    rename(simPc, 'G-TEST', 'G-OOPS')
    await syncCloud(simPc)
    at('2026-12-03T10:01:00Z')
    await syncCloud(second)
    at('2026-12-03T10:05:00Z')
    rename(simPc, 'G-OOPS', 'G-TEST')

    await level('2026-12-04', simPc, second, laptop)

    for (const computer of computers) expect(fleet(computer)).toEqual(['G-TEST/A35K'])
  })

  it('takes an undo made on another computer than the rename', async () => {
    at('2026-12-03T10:00:00Z')
    rename(simPc, 'G-TEST', 'G-OOPS')
    await syncCloud(simPc)
    at('2026-12-03T10:01:00Z')
    await syncCloud(second)
    at('2026-12-03T10:05:00Z')
    rename(second, 'G-OOPS', 'G-TEST')

    await level('2026-12-04', second, simPc, laptop)

    for (const computer of computers) expect(fleet(computer)).toEqual(['G-TEST/A35K'])
  })

  it('takes the latest of renames made on two of three computers, whoever passes them on', async () => {
    at('2026-12-03T10:00:00Z')
    rename(second, 'G-TEST', 'G-FIRS')
    await syncCloud(second)
    at('2026-12-03T11:00:00Z')
    rename(laptop, 'G-TEST', 'G-LAST')
    at('2026-12-03T12:00:00Z')
    await syncCloud(simPc)

    await level('2026-12-04', laptop, simPc, second)

    for (const computer of computers) expect(fleet(computer)).toEqual(['G-LAST/A35K'])
  })

  it('leaves nothing more to send once the name is everywhere', async () => {
    at('2026-12-03T10:00:00Z')
    rename(second, 'G-TEST', 'G-NEWW')
    await level('2026-12-04', second, simPc, laptop)

    for (const computer of computers) {
      const result = await runCursorSync(computer.db, cloud, SESSION, computer.dbPath, 'cloud')
      expect(result.tables.aircraft).toMatchObject({ pushed: 0, pulled: 0 })
    }
  })

  it('takes a registration handed from one aircraft to another in one go', async () => {
    at('2026-12-05T10:00:00Z')
    for (const computer of computers)
      createAircraft(computer.db, { registration: 'G-BBBB', icaoType: 'B738' })
    await level('2026-12-06', simPc, second, laptop)
    at('2026-12-07T10:00:00Z')
    rename(second, 'G-BBBB', 'G-CCCC')
    rename(second, 'G-TEST', 'G-BBBB')
    at('2026-12-07T11:00:00Z')
    // Edited again, so its row now comes after the one taking its old registration.
    setOperator(second, 'G-CCCC', 'Later Edit Air')

    await level('2026-12-08', second, simPc, laptop)

    for (const computer of computers) expect(fleet(computer)).toEqual(['G-BBBB/A35K', 'G-CCCC/B738'])
  })
})

describe('an aircraft folded into another (v2-merge.md R10)', () => {
  it('carries a rename of the copy made after the fold, and not the name it had before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const computer = newComputer()
    const other = newComputer()
    at('2026-12-01T10:00:00Z')
    const kept = createAircraft(computer.db, { registration: 'B-KQH', icaoType: 'B77W' })
    const otherCopy = createAircraft(other.db, { registration: 'B-HNR', icaoType: 'B77W' })
    const cloud = new FakeCloud()
    const syncCloud = (c: Computer) => runCursorSync(c.db, cloud, SESSION, c.dbPath, 'cloud')
    await syncCloud(other)
    await syncCloud(computer)
    const copy = listAircraft(computer.db).find((a) => a.registration === 'B-HNR')!
    expect(mergeEmptyAircraft(computer.db, copy.id, kept.id)).toBe(true)

    at('2026-12-02T10:00:00Z')
    updateAircraft(other.db, {
      id: otherCopy.id,
      registration: 'B-HNR',
      icaoType: 'B77W',
      operator: 'An Air'
    })
    await syncCloud(other)
    await syncCloud(computer)
    expect(registrations(computer)).toEqual(['B-KQH'])

    at('2026-12-03T10:00:00Z')
    updateAircraft(other.db, {
      id: otherCopy.id,
      registration: 'B-NEW',
      icaoType: 'B77W',
      operator: 'An Air'
    })
    await syncCloud(other)
    await syncCloud(computer)
    expect(registrations(computer)).toEqual(['B-NEW'])

    vi.useRealTimers()
    rmSync(computer.dir, { recursive: true, force: true })
    rmSync(other.dir, { recursive: true, force: true })
  })
})

describe('a match only one of the computers knows about (sync-stamps.md, R10)', () => {
  let cloud: FakeCloud
  let simPc: Computer
  let second: Computer

  const syncCloud = (computer: Computer) =>
    runCursorSync(computer.db, cloud, SESSION, computer.dbPath, 'cloud')

  const fleet = (computer: Computer): string[] =>
    listAircraft(computer.db)
      .map((a) => `${a.registration}/${a.icaoType}`)
      .sort()

  /** Enough rounds for both to have heard every answer. */
  async function level(day: string): Promise<void> {
    for (let round = 0; round < 3; round++) {
      at(`${day}T12:0${round}:00Z`)
      await syncCloud(simPc)
      at(`${day}T12:0${round}:30Z`)
      await syncCloud(second)
    }
  }

  /** The sim PC adds its aircraft and goes off; the second computer adds its own, and matches the two without the sim PC hearing of it. */
  async function matchOnTheSecondOnly(): Promise<void> {
    at('2026-12-01T10:00:00Z')
    createAircraft(simPc.db, { registration: 'G-TEST', icaoType: 'A35K' })
    await syncCloud(simPc)
    at('2026-12-02T10:00:00Z')
    createAircraft(second.db, { registration: 'G-TEST', icaoType: 'A35K' })
    await syncCloud(second)
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    cloud = new FakeCloud()
    simPc = newComputer()
    second = newComputer()
  })

  afterEach(() => {
    vi.useRealTimers()
    for (const computer of [simPc, second]) rmSync(computer.dir, { recursive: true, force: true })
  })

  it.each([
    ['', false, false],
    [', with a new aircraft under the old registration', true, false],
    [', with that new aircraft, and the renamed one edited after it', true, true]
  ])('takes a rename made there%s', async (_name, isAdded, isEditedAfter) => {
    await matchOnTheSecondOnly()
    at('2026-12-03T10:00:00Z')
    rename(second, 'G-TEST', 'G-NEWW')
    at('2026-12-03T11:00:00Z')
    if (isAdded) createAircraft(second.db, { registration: 'G-TEST', icaoType: 'B738' })
    at('2026-12-03T12:00:00Z')
    if (isEditedAfter) setOperator(second, 'G-NEWW', 'Later Edit Air')
    await syncCloud(second)

    await level('2026-12-04')

    const expected = isAdded ? ['G-NEWW/A35K', 'G-TEST/B738'] : ['G-NEWW/A35K']
    expect(fleet(simPc)).toEqual(expected)
    expect(fleet(second)).toEqual(expected)
  })

  it('does not merge two aircraft on a third computer that meets them all at once', async () => {
    await matchOnTheSecondOnly()
    at('2026-12-03T10:00:00Z')
    rename(second, 'G-TEST', 'G-NEWW')
    createAircraft(second.db, { registration: 'G-TEST', icaoType: 'B738' })
    at('2026-12-03T12:00:00Z')
    setOperator(second, 'G-NEWW', 'Later Edit Air')
    await syncCloud(second)
    const third = newComputer()

    at('2026-12-04T10:00:00Z')
    await syncCloud(third)

    expect(fleet(third)).toEqual(['G-NEWW/A35K', 'G-TEST/B738'])
    rmSync(third.dir, { recursive: true, force: true })
  })

  it.each([
    ['', '2026-12-03T10:00:00Z'],
    [', even when that computer’s clock was a year fast', '2027-12-03T10:00:00Z']
  ])(
    'takes a rename the sim PC made before the second computer added its copy%s',
    async (_name, secondClock) => {
      at('2026-12-01T10:00:00Z')
      createAircraft(simPc.db, { registration: 'G-TEST', icaoType: 'A35K' })
      await syncCloud(simPc)
      at('2026-12-02T10:00:00Z')
      rename(simPc, 'G-TEST', 'G-PCNM')
      at(secondClock)
      createAircraft(second.db, { registration: 'G-TEST', icaoType: 'A35K' })
      await syncCloud(second)

      await level('2026-12-04')
      expect(fleet(simPc)).toEqual(['G-PCNM/A35K'])
      expect(fleet(second)).toEqual(['G-PCNM/A35K'])
      at('2026-12-05T10:00:00Z')
      createAircraft(simPc.db, { registration: 'G-TEST', icaoType: 'B738' })
      await level('2026-12-05')

      expect(fleet(simPc)).toEqual(['G-PCNM/A35K', 'G-TEST/B738'])
      expect(fleet(second)).toEqual(['G-PCNM/A35K', 'G-TEST/B738'])
    }
  )

  it('files a flight under the aircraft here that already has the new registration', async () => {
    await matchOnTheSecondOnly()
    at('2026-12-03T10:00:00Z')
    rename(second, 'G-TEST', 'G-NEWW')
    createAircraft(simPc.db, { registration: 'G-NEWW', icaoType: 'A35K' })
    const renamed = listAircraft(second.db)[0]
    createFlight(second.db, { aircraftId: renamed.id, depIcao: 'EGLL', arrIcao: 'VHHH' })
    await syncCloud(second)

    await level('2026-12-04')

    const [flown] = listFlights(simPc.db)
    expect(listAircraft(simPc.db).find((a) => a.id === flown.aircraftId)?.registration).toBe('G-NEWW')
  })

  it('keeps the sim PC’s later name when the second computer only edited something else', async () => {
    await matchOnTheSecondOnly()
    at('2026-12-03T10:00:00Z')
    rename(simPc, 'G-TEST', 'G-PCNM')
    at('2026-12-03T11:00:00Z')
    setOperator(second, 'G-TEST', 'Later Edit Air')
    await syncCloud(second)

    await level('2026-12-04')

    expect(fleet(simPc)).toEqual(['G-PCNM/A35K'])
    expect(fleet(second)).toEqual(['G-PCNM/A35K'])
  })

  it('brings back the sim PC’s aircraft when it had only deleted a copy the second computer matched', async () => {
    at('2026-12-01T10:00:00Z')
    const onSimPc = createAircraft(simPc.db, { registration: 'G-TEST', icaoType: 'A35K' })
    await syncCloud(simPc)
    at('2026-12-02T10:00:00Z')
    createAircraft(second.db, { registration: 'G-TEST', icaoType: 'A35K' })
    await syncCloud(second)
    at('2026-12-03T10:00:00Z')
    deleteAircraft(simPc.db, onSimPc.id)
    rename(second, 'G-TEST', 'G-NEWW')
    await syncCloud(second)

    await level('2026-12-04')

    expect(fleet(simPc)).toEqual(['G-NEWW/A35K'])
  })

  it('ignores a list of matches that is not one', async () => {
    at('2026-12-01T10:00:00Z')
    createAircraft(simPc.db, { registration: 'G-TEST', icaoType: 'A35K' })
    await syncCloud(simPc)
    const pulled = await cloud.syncPullPage('', '', 'aircraft', null)
    const uuid = pulled.rows[0].uuid
    const bad = [
      'text',
      [null, 7, { uuid: 7 }],
      [{ uuid, registration: 'x'.repeat(100), at: '' }],
      Array.from({ length: 500 }, () => ({ uuid: 'unknown', registration: 'G-TEST', at: 'later' }))
    ]
    for (const [index, matched] of bad.entries()) {
      const data = JSON.stringify({ registration: `G-BAD${index}`, icaoType: 'A320', matched })
      await cloud.syncPush('', '', 'aircraft', [
        { uuid: `bad-${index}`, updatedAt: '2026-12-02T10:00:00.000Z', data }
      ])
    }

    await syncCloud(simPc)

    expect(fleet(simPc)).toEqual(['G-BAD0/A320', 'G-BAD1/A320', 'G-BAD2/A320', 'G-BAD3/A320', 'G-TEST/A35K'])
  })
})
