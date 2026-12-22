/**
 * Sync between computers whose clocks are wrong (DevVault `Projects/WingLog/plans/sync-stamps.md`, R2): real databases and the real engine,
 * each computer with a clock of its own, over the home network, through the cloud, or both.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAircraft, listAircraft, updateAircraft } from '../db/aircraft-repo'
import { createAirline, deleteAirline, listAirlines, updateAirline } from '../db/airline-repo'
import { createDb, type WingLogDb } from '../db/client'
import { completeFlight, createFlight, listFlights, startFlight } from '../db/flight-repo'
import { deleteOwnRoutine, listOwnRoutines, saveOwnRoutine } from '../db/gsx-routine-repo'
import { createScheduledFlight } from '../db/scheduled-flight-repo'
import { aircraft, airline, flight, scheduledFlight } from '../db/schema'
import { nextStamp } from '../db/stamp'
import { highestChangeSeq, ownEpoch } from '../db/sync-change-repo'
import { LanSyncClient } from '../host-link/lan-sync-client'
import { twinSyncDeviceQueries, twinSyncQueries } from '../lan/twin-sync'
import { runCursorSync } from './cursor-sync'
import { FakeCloud } from './fake-cloud'
import type { GsxRoutine } from '@shared/gsx-routines'

const SESSION = { email: 'pilot@example.com', token: 'test-token' }
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const START = Date.parse('2026-12-01T10:00:00.000Z')

/** A computer: its database, and how far its clock is out. */
interface Computer {
  db: WingLogDb
  dbPath: string
  dir: string
  skewMs: number
}

/** The real time, which every computer's clock is read from. */
let trueTime = START
const made: Computer[] = []

/** Sets the clock to what this computer's says now. */
function on(computer: Computer): void {
  vi.setSystemTime(new Date(trueTime + computer.skewMs))
}

function newComputer(skewMs = 0): Computer {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  const dir = mkdtempSync(join(tmpdir(), 'winglog-clocks-'))
  const computer = { db, dir, dbPath: join(dir, 'winglog.db'), skewMs }
  made.push(computer)
  return computer
}

/** One sync of the second computer with the sim PC, over the same client and lookups the link uses, each side on its own clock. */
async function syncOverLink(second: Computer, simPc: Computer): Promise<void> {
  const open = twinSyncQueries(simPc.db)
  const forDevice = twinSyncDeviceQueries(simPc.db, simPc.dbPath)
  const client = new LanSyncClient(
    async (name, ...args) => {
      on(simPc)
      try {
        const answer = await (name in forDevice ? forDevice[name](1, ...args) : open[name](...args))
        return JSON.parse(JSON.stringify(answer))
      } finally {
        on(second)
      }
    },
    () => ownEpoch(second.db)
  )
  on(second)
  await runCursorSync(second.db, client, SESSION, second.dbPath, 'host')
}

async function syncWithCloud(computer: Computer, cloud: FakeCloud): Promise<void> {
  on(computer)
  await runCursorSync(computer.db, cloud, SESSION, computer.dbPath, 'cloud')
}

/** Computers, and one round of the syncs between them. */
interface Layout {
  computers: Computer[]
  round: (() => Promise<void>)[]
}

/** Syncs until a whole round writes nothing anywhere. */
async function settle({ computers, round }: Layout): Promise<boolean> {
  const counts = (): string => computers.map((computer) => highestChangeSeq(computer.db)).join()
  for (let i = 0; i < 8; i++) {
    const before = counts()
    for (const sync of round) await sync()
    if (before === counts()) return true
  }
  return false
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  trueTime = START
})

afterEach(() => {
  vi.useRealTimers()
  for (const computer of made.splice(0)) rmSync(computer.dir, { recursive: true, force: true })
})

const BARE = { registration: 'G-TEST', icaoType: 'A35K' }
const onlyAircraft = (computer: Computer) => listAircraft(computer.db)[0]
const routine = (name: string): GsxRoutine => ({
  id: 'cabin-turn',
  name,
  stages: [{ services: ['Cleaning'], startsWhen: [] }],
  answerGsxChoice: true,
  fuel: 'ask'
})
const saveRoutine = (computer: Computer, name: string): void => {
  on(computer)
  saveOwnRoutine(computer.db, routine(name))
}
const routineNames = (computer: Computer): string =>
  listOwnRoutines(computer.db)
    .routines.map((r) => r.name)
    .join()

describe.each([
  ['the sim PC 10 minutes fast', 10 * MINUTE, 0],
  ['the Mac 10 minutes slow', 0, -10 * MINUTE],
  ['the Mac 10 minutes fast', 0, 10 * MINUTE],
  ['the sim PC 6 years slow', -6 * 365 * DAY, 0],
  ['the sim PC 3 days fast', 3 * DAY, 0],
  ['the sim PC 2 years fast', 2 * 365 * DAY, 0]
])('with %s', (_name, pcSkew, macSkew) => {
  let pc: Computer
  let mac: Computer

  beforeEach(() => {
    pc = newComputer(pcSkew)
    mac = newComputer(macSkew)
  })

  const sync = async (times = 1): Promise<void> => {
    for (let i = 0; i < times; i++) await syncOverLink(mac, pc)
  }
  const operator = (computer: Computer, value: string): void => {
    on(computer)
    updateAircraft(computer.db, { ...BARE, operator: value, id: onlyAircraft(computer).id })
  }
  const operators = () => [onlyAircraft(pc).operator, onlyAircraft(mac).operator]
  const later = (): void => {
    trueTime += MINUTE
  }

  it('a new aircraft on the sim PC reaches the Mac', async () => {
    on(pc)
    createAircraft(pc.db, BARE)

    await sync()

    expect(listAircraft(mac.db)).toHaveLength(1)
  })

  it('the Mac changes what the sim PC wrote, and it holds', async () => {
    on(pc)
    createAircraft(pc.db, { ...BARE, operator: 'PC' })
    await sync()
    later()
    operator(mac, 'Mac')

    await sync(2)

    expect(operators()).toEqual(['Mac', 'Mac'])
  })

  it('then the sim PC changes what the Mac wrote, and it holds', async () => {
    on(pc)
    createAircraft(pc.db, BARE)
    await sync()
    later()
    operator(mac, 'Mac')
    await sync()
    later()
    operator(pc, 'PC')

    await sync(2)

    expect(operators()).toEqual(['PC', 'PC'])
  })

  it('once both clocks are put right, edits made in turn hold', async () => {
    on(pc)
    createAircraft(pc.db, BARE)
    operator(pc, 'wrong clock')
    await sync()
    pc.skewMs = 0
    mac.skewMs = 0
    later()
    operator(mac, 'first')
    await sync()
    later()
    operator(pc, 'second')

    await sync(2)

    expect(operators()).toEqual(['second', 'second'])
  })

  it('a GSX routine changed on the Mac after the sim PC saved it holds', async () => {
    saveRoutine(pc, 'PC')
    await sync()
    later()
    saveRoutine(mac, 'Mac')

    await sync(2)

    expect([routineNames(pc), routineNames(mac)]).toEqual(['Mac', 'Mac'])
  })
})

it('a flight planned on the Mac reaches a sim PC six years slow, and comes back flown', async () => {
  const pc = newComputer(-6 * 365 * DAY)
  const mac = newComputer()
  on(mac)
  const plane = createAircraft(mac.db, BARE)
  createFlight(mac.db, { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
  await syncOverLink(mac, pc)

  on(pc)
  const [planned] = listFlights(pc.db)
  startFlight(pc.db, planned.id, 5000)
  completeFlight(pc.db, planned.id, 3000)
  await syncOverLink(mac, pc)

  expect(listFlights(mac.db)).toMatchObject([{ status: 'completed', fuelBurnKg: 2000 }])
})

/** A pair on the home network; three on the cloud, either editor syncing first; and a Mac on both, between the sim PC and a laptop. */
const LAYOUTS: Record<string, () => Layout> = {
  'two on the home network': () => {
    const [pc, mac] = [newComputer(10 * HOUR), newComputer()]
    return { computers: [pc, mac], round: [() => syncOverLink(mac, pc)] }
  },
  'three on the cloud': () => {
    const cloud = new FakeCloud()
    const computers = [newComputer(10 * HOUR), newComputer(), newComputer()]
    return { computers, round: computers.map((computer) => () => syncWithCloud(computer, cloud)) }
  },
  'three on the cloud, the second syncing first': () => {
    const cloud = new FakeCloud()
    const [a, b, c] = [newComputer(10 * HOUR), newComputer(), newComputer()]
    return { computers: [a, b, c], round: [b, a, c].map((computer) => () => syncWithCloud(computer, cloud)) }
  },
  'a Mac on both, between the sim PC and a laptop': () => {
    const cloud = new FakeCloud()
    const [pc, mac, laptop] = [newComputer(10 * HOUR), newComputer(), newComputer()]
    return {
      computers: [pc, mac, laptop],
      round: [
        () => syncWithCloud(mac, cloud),
        () => syncOverLink(mac, pc),
        () => syncWithCloud(laptop, cloud)
      ]
    }
  }
}

/**
 * Everyone's data is stamped ten hours ahead by the first computer's clock, which is then put right: each computer's next edit of a row gets
 * the same millisecond after it, so the two copies can only be settled by what they hold.
 */
async function stampedAhead(layout: string, seed: (computer: Computer) => void): Promise<Layout> {
  const built = LAYOUTS[layout]()
  const [first] = built.computers
  on(first)
  seed(first)
  expect(await settle(built)).toBe(true)
  first.skewMs = 0
  trueTime += MINUTE
  return built
}

/** Every computer holds the same thing and has stopped sending; returns it. */
async function theSameEverywhere<T>(layout: Layout, read: (computer: Computer) => T): Promise<T> {
  const settled = await settle(layout)
  const all = layout.computers.map(read)
  expect({ all, settled }).toEqual({ all: all.map(() => all[0]), settled: true })
  return all[0]
}

const AIRLINE = { name: 'start', colour: '#112233' }
const renameAirline = (computer: Computer, name: string): void => {
  on(computer)
  updateAirline(computer.db, { id: listAirlines(computer.db)[0].id, name })
}

/** Four airlines and four aircraft, with a flight and a scheduled flight on the first of them. */
function fleet(computer: Computer): void {
  const airlines = ['Start', 'X', 'Y', 'Z'].map((name) => createAirline(computer.db, { ...AIRLINE, name }))
  const planes = ['G-A', 'G-B', 'G-C', 'G-D'].map((registration) =>
    createAircraft(computer.db, { registration, icaoType: 'A320', airlineId: airlines[0].id })
  )
  createFlight(computer.db, { aircraftId: planes[0].id, depIcao: 'EGLL', arrIcao: 'EGCC' })
  createScheduledFlight(computer.db, {
    aircraftId: planes[0].id,
    depIcao: 'EGLL',
    arrIcao: 'EGCC',
    scheduledOutUtc: '2026-12-05T10:00:00.000Z'
  })
}

/** The tables with a parent, and what each computer can point the first row at. */
const REFERENCES = [
  { name: 'an aircraft’s airline', table: aircraft, key: 'airlineId' },
  { name: 'a flight’s airline', table: flight, key: 'airlineId' },
  { name: 'a flight’s aircraft', table: flight, key: 'aircraftId' },
  { name: 'a scheduled flight’s aircraft', table: scheduledFlight, key: 'aircraftId' }
] as const

/** Points the table's first row at another parent, by that parent's name: local ids differ from computer to computer. */
function pointAt(computer: Computer, reference: (typeof REFERENCES)[number], choice: number): void {
  on(computer)
  const { table, key } = reference
  const parent =
    key === 'airlineId'
      ? computer.db
          .select()
          .from(airline)
          .where(eq(airline.name, ['X', 'Y', 'Z'][choice]))
          .get()
      : computer.db
          .select()
          .from(aircraft)
          .where(eq(aircraft.registration, ['G-B', 'G-C', 'G-D'][choice]))
          .get()
  const first = computer.db.select().from(table).get()!
  // The tables share these two columns; drizzle cannot type one update over a union of them.
  const target = table as typeof flight
  computer.db
    .update(target)
    .set({ [key]: parent!.id, updatedAt: nextStamp(target.updatedAt) })
    .where(eq(target.id, first.id))
    .run()
}

/** The uuid of the parent the table's first row points at. */
function parentOf(computer: Computer, { table, key }: (typeof REFERENCES)[number]): string | undefined {
  const id = (computer.db.select().from(table).get() as unknown as Record<string, number>)[key]
  const parents = key === 'airlineId' ? airline : aircraft
  return computer.db.select().from(parents).where(eq(parents.id, id)).get()?.uuid ?? undefined
}

describe.each(Object.keys(LAYOUTS))('two copies with the same time, %s', (name) => {
  describe.each([
    [0, 1],
    [1, 0]
  ])('computer %d editing first and then %d', (x, y) => {
    it('settles a routine both changed', async () => {
      const layout = await stampedAhead(name, (c) => saveRoutine(c, 'start'))
      const { computers } = layout
      saveRoutine(computers[x], 'aaa')
      saveRoutine(computers[y], 'zzz')
      if (computers[2]) saveRoutine(computers[2], 'mmm')

      await theSameEverywhere(layout, routineNames)
    })

    it('lets a routine’s delete win over a change', async () => {
      const layout = await stampedAhead(name, (c) => saveRoutine(c, 'start'))
      const { computers } = layout
      on(computers[x])
      deleteOwnRoutine(computers[x].db, 'cabin-turn')
      saveRoutine(computers[y], 'zzz')

      expect(await theSameEverywhere(layout, routineNames)).toBe('')
    })

    it('settles an airline both renamed', async () => {
      const layout = await stampedAhead(name, (c) => void createAirline(c.db, AIRLINE))
      const { computers } = layout
      renameAirline(computers[x], 'aaa')
      renameAirline(computers[y], 'zzz')
      if (computers[2]) renameAirline(computers[2], 'mmm')

      await theSameEverywhere(layout, (c) => listAirlines(c.db).map((a) => a.name))
    })

    it('lets an airline’s delete win over a rename', async () => {
      const layout = await stampedAhead(name, (c) => void createAirline(c.db, AIRLINE))
      const { computers } = layout
      on(computers[x])
      deleteAirline(computers[x].db, listAirlines(computers[x].db)[0].id, { keepAircraftActive: true })
      renameAirline(computers[y], 'zzz')

      const rows = await theSameEverywhere(layout, (c) =>
        c.db
          .select()
          .from(airline)
          .all()
          .map((a) => [a.name, a.deletedAt])
      )
      expect(rows[0][1]).not.toBeNull()
    })

    it.each(REFERENCES)('settles $name, changed on both', async (reference) => {
      const layout = await stampedAhead(name, fleet)
      const { computers } = layout
      pointAt(computers[x], reference, 0)
      pointAt(computers[y], reference, 1)
      if (computers[2]) pointAt(computers[2], reference, 2)

      expect(await theSameEverywhere(layout, (c) => parentOf(c, reference))).toBeDefined()
    })
  })
})

describe('a laptop on the cloud that made no edit of its own gets the winner', () => {
  /** The sim PC and the Mac change one thing apart; the Mac reaches the cloud first, so the laptop has the Mac's copy before the winner. */
  async function run(
    seed: (computer: Computer) => void,
    edit: (computer: Computer, name: string) => void,
    read: (computer: Computer) => string
  ): Promise<void> {
    const cloud = new FakeCloud()
    const [pc, mac, laptop] = [newComputer(10 * HOUR), newComputer(), newComputer()]
    const computers = [pc, mac, laptop]
    const round = [
      () => syncOverLink(mac, pc),
      () => syncWithCloud(mac, cloud),
      () => syncWithCloud(laptop, cloud)
    ]
    on(pc)
    seed(pc)
    expect(await settle({ computers, round })).toBe(true)
    pc.skewMs = 0
    trueTime += MINUTE
    edit(pc, 'zzz')
    edit(mac, 'aaa')
    await syncWithCloud(mac, cloud)
    await syncWithCloud(mac, cloud)
    await syncWithCloud(laptop, cloud)

    expect(await theSameEverywhere({ computers, round }, read)).toBe('zzz')
  }

  it('for a routine', () => run((c) => saveRoutine(c, 'start'), saveRoutine, routineNames))

  it('for an airline', () =>
    run(
      (c) => void createAirline(c.db, AIRLINE),
      renameAirline,
      (c) => listAirlines(c.db)[0].name
    ))
})

describe('a flight’s aircraft that the sim PC and the Mac know by different uuids, changed on both ends', () => {
  const uuidOf = (digit: string): string => `${digit.repeat(8)}-0000-4000-8000-000000000000`

  /** An aircraft whose uuid starts as given, so the order the uuids sort in is the test's choice. */
  function addAircraft(computer: Computer, registration: string, digit: string): void {
    const { id } = createAircraft(computer.db, { registration, icaoType: 'A320' })
    computer.db
      .update(aircraft)
      .set({ uuid: uuidOf(digit), updatedAt: nextStamp(aircraft.updatedAt) })
      .where(eq(aircraft.id, id))
      .run()
  }

  const aircraftNamed = (computer: Computer, registration: string): number =>
    listAircraft(computer.db).find((a) => a.registration === registration)!.id

  function moveFlight(computer: Computer, registration: string): void {
    on(computer)
    computer.db
      .update(flight)
      .set({ aircraftId: aircraftNamed(computer, registration), updatedAt: nextStamp(flight.updatedAt) })
      .run()
  }

  const flownBy = (computer: Computer): string => {
    const id = computer.db.select().from(flight).get()!.aircraftId
    return listAircraft(computer.db).find((a) => a.id === id)!.registration
  }

  it.each([
    ['f', '1', '8'],
    ['8', 'f', '1'],
    ['f', '8', '1']
  ])('settles, with uuids starting %s on the sim PC, %s on the Mac and %s for the other', async (p, m, r) => {
    const layout = LAYOUTS['a Mac on both, between the sim PC and a laptop']()
    const [pc, mac, laptop] = layout.computers
    on(pc)
    addAircraft(pc, 'G-ONE', p)
    addAircraft(pc, 'G-TWO', r)
    addAircraft(pc, 'G-NIL', '0')
    createFlight(pc.db, { aircraftId: aircraftNamed(pc, 'G-NIL'), depIcao: 'EGLL', arrIcao: 'EGCC' })
    on(mac)
    addAircraft(mac, 'G-ONE', m)
    expect(await settle(layout)).toBe(true)
    pc.skewMs = 0
    trueTime += MINUTE

    moveFlight(pc, 'G-ONE')
    moveFlight(laptop, 'G-TWO')

    expect(await theSameEverywhere(layout, flownBy)).toBe('G-TWO')
  })
})
