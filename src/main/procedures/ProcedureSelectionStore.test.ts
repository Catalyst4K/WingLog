import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { NavdataLeg, NavdataProcedureOption, ProcedureSelection } from '@shared/ipc'
import { emptyProcedureSelection } from '@shared/procedure-selection'
import { VECTORS_TRANSITION } from '@shared/route'
import { createAircraft } from '../db/aircraft-repo'
import { createDb, type WingLogDb } from '../db/client'
import { createFlight, getFlight, getLiveFlight, setArrIcao, setSelectedProcedures } from '../db/flight-repo'
import { logger } from '../logging/logger'
import { ProcedureSelectionStore } from './ProcedureSelectionStore'

vi.mock('../logging/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }))

const proc = (identifier: string, transition: string | null = null): NavdataProcedureOption => ({
  identifier,
  transition
})

const leg = (fixIdent: string): NavdataLeg => ({
  type: 4,
  fixIdent,
  fixType: 'W',
  fixLatitude: 10,
  fixLongitude: 20,
  turnDirection: 0,
  courseDeg: 0,
  altitude1: 0,
  altitude2: 0,
  speedLimit: 0,
  routeDistanceM: 0
})

const OFP = JSON.stringify({
  general: { sid_ident: 'BPK7F' },
  navlog: {
    fix: [
      {
        ident: 'A',
        type: 'wpt',
        pos_lat: '1',
        pos_long: '1',
        altitude_feet: '3000',
        stage: 'CLB',
        via_airway: 'BPK7F'
      },
      {
        ident: 'B',
        type: 'wpt',
        pos_lat: '2',
        pos_long: '2',
        altitude_feet: '35000',
        stage: 'CRZ',
        via_airway: 'UL9'
      }
    ]
  }
})

const ZJSY = [proc('ILS X 08', 'SY400'), proc('ILS Z 08', 'SY498')]

const chosen = (over: Partial<ProcedureSelection> = {}): ProcedureSelection => ({
  ...emptyProcedureSelection(),
  ...over
})

/** A store on a real in-memory database, with a fake navdata cache the test fills and a flight it says is shown. */
function setup() {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
  const state = {
    shownId: undefined as number | undefined,
    approaches: {} as Record<string, NavdataProcedureOption[]>,
    starLegs: [] as NavdataLeg[],
    refreshed: new Set<(icao: string) => void>()
  }
  const announced: (ProcedureSelection | null)[] = []
  const makeStore = (database: WingLogDb = db): ProcedureSelectionStore => {
    const store = new ProcedureSelectionStore({
      shownFlight: () => (state.shownId === undefined ? undefined : getLiveFlight(database, state.shownId)),
      save: (id, selection) => setSelectedProcedures(database, id, selection),
      navdata: {
        listApproaches: (icao) => state.approaches[icao] ?? [],
        getProcedureWaypoints: (_icao: string, kind: string) => (kind === 'star' ? state.starLegs : []),
        onAirportRefreshed: (listener: (icao: string) => void) => {
          state.refreshed.add(listener)
          return () => state.refreshed.delete(listener)
        }
      }
    })
    store.on('changed', (selection) => announced.push(selection))
    return store
  }
  const flight = (over: Partial<Parameters<typeof createFlight>[1]> = {}) =>
    createFlight(db, { aircraftId, depIcao: 'ZGGG', arrIcao: 'ZJSY', ofpJson: OFP, ...over })
  return { db, state, announced, store: makeStore(), makeStore, flight }
}

beforeEach(() => {
  vi.mocked(logger.info).mockClear()
  vi.mocked(logger.warn).mockClear()
})

describe('ProcedureSelectionStore: which flight it holds', () => {
  it("loads a flight's saved choice when it becomes the flight shown, and announces it", () => {
    const { db, state, store, announced, flight } = setup()
    const f = flight()
    setSelectedProcedures(
      db,
      f.id,
      chosen({ sidIdent: 'BPK7F', starIdent: 'UPRS2C', approachIdent: 'ILS Z 08' })
    )
    expect(store.current()).toBeUndefined()
    state.shownId = f.id
    store.refresh()
    expect(store.current()).toMatchObject({
      sidIdent: 'BPK7F',
      starIdent: 'UPRS2C',
      approachIdent: 'ILS Z 08'
    })
    expect(announced).toEqual([store.current()])
  })

  it('announces nothing more for the same flight', () => {
    const { state, store, announced, flight } = setup()
    state.shownId = flight().id
    store.refresh()
    store.refresh()
    store.refresh()
    expect(announced).toHaveLength(1)
  })

  it("takes up a choice written on the flight's row by another WingLog (a twin's sync), and announces it", () => {
    // The row changes, not the flight shown: the store's own copy must follow it, or the box and the route keep the old choice.
    const { db, state, store, announced, flight } = setup()
    const f = flight()
    setSelectedProcedures(db, f.id, chosen({ starIdent: 'BETY3A', approachIdent: 'ILS 07C' }))
    state.shownId = f.id
    store.refresh()
    announced.length = 0

    setSelectedProcedures(
      db,
      f.id,
      chosen({ starIdent: 'BETY3A', approachIdent: 'ILS 07L', approachTransition: 'LIMES' })
    )
    store.refresh()

    expect(store.current()).toMatchObject({ approachIdent: 'ILS 07L', approachTransition: 'LIMES' })
    expect(announced).toEqual([store.current()])
    // Nothing more to announce while the row and the copy agree.
    store.refresh()
    expect(announced).toHaveLength(1)
  })

  it("loads the next flight's own choice, not the finished flight's", () => {
    // After a flight completes the one planned next is shown; it must never be built from the finished flight's procedures.
    const { db, state, store, flight } = setup()
    const first = flight()
    setSelectedProcedures(db, first.id, chosen({ sidIdent: 'FIRST1A', approachIdent: 'ILS 08' }))
    state.shownId = first.id
    store.refresh()
    store.set(chosen({ sidIdent: 'CHANGED', approachIdent: 'ILS 08' }), 'phone')

    const next = flight({ depIcao: 'EGLL', arrIcao: 'EGCC' })
    setSelectedProcedures(db, next.id, chosen({ sidIdent: 'NEXT2B' }))
    state.shownId = next.id
    store.refresh()
    expect(store.current()).toMatchObject({ sidIdent: 'NEXT2B', approachIdent: null })
    expect(getFlight(db, first.id)?.selectedSidIdent).toBe('CHANGED')
  })

  it('announces none, and holds none, when no flight is shown any more', () => {
    const { state, store, announced, flight } = setup()
    state.shownId = flight().id
    store.refresh()
    state.shownId = undefined
    store.refresh()
    expect(store.current()).toBeUndefined()
    expect(announced.at(-1)).toBeNull()
    store.refresh()
    expect(announced).toHaveLength(2)
  })
})

describe('ProcedureSelectionStore: the approach chosen, for the tracking', () => {
  it('names the approach, its airport and transition for the flight shown, and none for any other flight', () => {
    const { db, state, store, flight } = setup()
    const f = flight()
    setSelectedProcedures(db, f.id, chosen({ approachIdent: 'ILS Z 08', approachTransition: 'SY498' }))
    state.shownId = f.id
    store.refresh()
    expect(store.approachRequest(f.id)).toMatchObject({
      icao: 'ZJSY',
      kind: 'approach',
      identifier: 'ILS Z 08',
      transition: 'SY498'
    })
    expect(store.approachRequest(f.id + 1)).toBeNull()
  })

  it('is null when no approach is chosen, and when no flight is shown', () => {
    const { state, store, flight } = setup()
    const f = flight()
    expect(store.approachRequest(f.id)).toBeNull()
    state.shownId = f.id
    store.refresh()
    expect(store.approachRequest(f.id)).toBeNull()
  })
})

describe('ProcedureSelectionStore: whether the approach was chosen or only suggested (D4)', () => {
  const ils = [proc('ILS 09L'), proc('ILS 27R')]

  it('an approach the store suggested is not chosen; one a screen sets is', () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ils
    const f = flight()
    state.shownId = f.id
    store.refresh()
    const suggested = store.current()?.approachIdent
    expect(suggested).toBeTruthy()
    expect(store.approachChosen(f.id)).toBe(false)
    const other = ils.find((o) => o.identifier !== suggested)!.identifier
    store.set({ ...store.current()!, approachIdent: other, approachTransition: null }, 'window')
    expect(store.approachChosen(f.id)).toBe(true)
    // Picking the first suggestion again later is the pilot's choice too.
    store.set({ ...store.current()!, approachIdent: suggested!, approachTransition: null }, 'phone')
    expect(store.approachChosen(f.id)).toBe(true)
  })

  it('an approach already on the flight when it is shown (a restart, or an earlier choice) counts as chosen', () => {
    const { db, state, store, flight } = setup()
    state.approaches.ZJSY = ils
    const f = flight()
    setSelectedProcedures(db, f.id, chosen({ approachIdent: 'ILS 27R' }))
    state.shownId = f.id
    store.refresh()
    expect(store.approachChosen(f.id)).toBe(true)
  })

  it('is true for a flight that is not the one shown, and when no approach is held', () => {
    const { state, store, flight } = setup()
    const f = flight()
    state.shownId = f.id
    store.refresh()
    expect(store.approachChosen(f.id + 1)).toBe(true)
    expect(store.approachChosen(f.id)).toBe(true)
  })

  it('a change to another part of the choice leaves the approach suggested', () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ils
    const f = flight()
    state.shownId = f.id
    store.refresh()
    store.set({ ...store.current()!, sidIdent: 'XYZ1A' }, 'window')
    expect(store.approachChosen(f.id)).toBe(false)
  })
})

describe('ProcedureSelectionStore: chosen or suggested, through the store other paths (D4)', () => {
  it('stays suggested when the store swaps its own suggestion for the approach the STAR leads into', () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    const f = flight()
    state.shownId = f.id
    store.refresh()
    state.starLegs = [leg('SY498')]
    store.set(chosen({ ...store.current(), starIdent: 'UPRS2C' }), 'phone')
    expect(store.current()?.approachIdent).toBe('ILS Z 08')
    expect(store.approachChosen(f.id)).toBe(false)
  })

  it("a pilot's pick followed by the suggested approach again is never swapped for the STAR's approach", () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    const f = flight()
    state.shownId = f.id
    store.refresh()
    const suggested = store.current()!.approachIdent!
    store.set({ ...store.current()!, approachIdent: 'ILS Z 08', approachTransition: null }, 'window')
    store.set({ ...store.current()!, approachIdent: suggested, approachTransition: null }, 'window')
    state.starLegs = [leg('SY498')]
    store.set(chosen({ ...store.current(), starIdent: 'UPRS2C' }), 'window')
    expect(store.current()?.approachIdent).toBe(suggested)
    expect(store.approachChosen(f.id)).toBe(true)
  })

  it('takes up a row written by another WingLog: the same approach stays suggested, a different one is chosen', () => {
    const { db, state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    const f = flight()
    state.shownId = f.id
    store.refresh()
    const suggested = store.current()!.approachIdent!
    setSelectedProcedures(db, f.id, chosen({ ...store.current(), sidIdent: 'BPK7F' }))
    store.refresh()
    expect(store.approachChosen(f.id)).toBe(false)
    setSelectedProcedures(db, f.id, chosen({ ...store.current(), approachIdent: 'ILS Z 08' }))
    expect(suggested).not.toBe('ILS Z 08')
    store.refresh()
    expect(store.approachChosen(f.id)).toBe(true)
  })

  it('a new arrival airport clears the approach, and the approach suggested for it is suggested again', () => {
    const { db, state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    state.approaches.ZGSZ = [proc('ILS 33')]
    const f = flight()
    state.shownId = f.id
    store.refresh()
    store.set({ ...store.current()!, approachIdent: 'ILS Z 08', approachTransition: null }, 'window')
    expect(store.approachChosen(f.id)).toBe(true)
    setArrIcao(db, f.id, 'ZGSZ')
    store.refresh()
    expect(store.current()?.approachIdent).toBe('ILS 33')
    expect(store.approachChosen(f.id)).toBe(false)
  })

  it('showing another flight and coming back keeps the suggestion: a saved approach equal to the default counts as suggested again', () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    const a = flight()
    const b = flight()
    state.shownId = a.id
    store.refresh()
    expect(store.approachChosen(a.id)).toBe(false)
    state.shownId = b.id
    store.refresh()
    state.shownId = a.id
    store.refresh()
    expect(store.approachChosen(a.id)).toBe(false)
  })

  it('a flight Dispatch saved with the default approach (nothing says it was a suggestion) loads as suggested, also after a restart', () => {
    const { db, state, makeStore, flight } = setup()
    state.approaches.ZJSY = ZJSY
    const f = flight()
    setSelectedProcedures(db, f.id, chosen({ approachIdent: 'ILS X 08', approachTransition: null }))
    state.shownId = f.id
    const first = makeStore()
    first.refresh()
    expect(first.approachChosen(f.id)).toBe(false)
    const restarted = makeStore()
    restarted.refresh()
    expect(restarted.approachChosen(f.id)).toBe(false)
  })

  it('a saved approach that is not the default, or whose transition is not, loads as chosen', () => {
    const { db, state, makeStore, flight } = setup()
    state.approaches.ZJSY = ZJSY
    const f = flight()
    setSelectedProcedures(db, f.id, chosen({ approachIdent: 'ILS Z 08', approachTransition: 'SY498' }))
    state.shownId = f.id
    const other = makeStore()
    other.refresh()
    expect(other.approachChosen(f.id)).toBe(true)
    setSelectedProcedures(db, f.id, chosen({ approachIdent: 'ILS X 08', approachTransition: 'SY400' }))
    const transition = makeStore()
    transition.refresh()
    expect(transition.approachChosen(f.id)).toBe(true)
  })

  it('with no navdata cached for the arrival at load, the saved approach counts as chosen', () => {
    const { db, state, makeStore, flight } = setup()
    const f = flight()
    setSelectedProcedures(db, f.id, chosen({ approachIdent: 'ILS X 08', approachTransition: null }))
    state.shownId = f.id
    const store = makeStore()
    store.refresh()
    expect(store.approachChosen(f.id)).toBe(true)
  })

  it('choosing a transition for the suggested approach confirms it', () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    const f = flight()
    state.shownId = f.id
    store.refresh()
    expect(store.current()?.approachIdent).toBe('ILS X 08')
    expect(store.approachChosen(f.id)).toBe(false)
    store.set({ ...store.current()!, approachTransition: 'SY400' }, 'window')
    expect(store.current()?.approachIdent).toBe('ILS X 08')
    expect(store.approachChosen(f.id)).toBe(true)
  })
})

describe('ProcedureSelectionStore: a choice set by a screen', () => {
  it('replaces the choice, saves it on the flight, announces it and logs where it came from', () => {
    const { db, state, store, announced, flight } = setup()
    const f = flight()
    state.shownId = f.id
    store.refresh()
    store.set(chosen({ sidIdent: 'BPK7F', starIdent: 'UPRS2C' }), 'phone')
    expect(store.current()).toMatchObject({ sidIdent: 'BPK7F', starIdent: 'UPRS2C' })
    expect(announced.at(-1)).toMatchObject({ sidIdent: 'BPK7F', starIdent: 'UPRS2C' })
    expect(getFlight(db, f.id)).toMatchObject({ selectedSidIdent: 'BPK7F', selectedStarIdent: 'UPRS2C' })
    expect(
      vi
        .mocked(logger.info)
        .mock.calls.some((c) => /\[selection\] flight \d+: SID BPK7F.*\(from the phone\)/.test(String(c[0])))
    ).toBe(true)
  })

  it('changes nothing for a choice equal to the one held: no announcement, no save', () => {
    const { db, state, store, announced, flight } = setup()
    const f = flight()
    state.shownId = f.id
    store.refresh()
    store.set(chosen({ sidIdent: 'X' }), 'window')
    const count = announced.length
    const saved = getFlight(db, f.id)
    store.set(chosen({ sidIdent: 'X' }), 'phone')
    expect(announced).toHaveLength(count)
    expect(getFlight(db, f.id)).toEqual(saved)
  })

  it('takes the last choice it was sent: two screens in a row converge on the second', () => {
    const { state, store, announced, flight } = setup()
    state.shownId = flight().id
    store.refresh()
    store.set(chosen({ sidIdent: 'FROM_WINDOW' }), 'window')
    store.set(chosen({ sidIdent: 'FROM_PHONE' }), 'phone')
    expect(store.current()?.sidIdent).toBe('FROM_PHONE')
    expect(announced.at(-1)?.sidIdent).toBe('FROM_PHONE')
  })

  it('saves every change, so a store started again on the same database (a restart) has the choice', () => {
    const { db, state, store, makeStore, flight } = setup()
    const f = flight()
    state.shownId = f.id
    store.refresh()
    store.set(chosen({ sidIdent: 'BPK7F' }), 'window')
    store.set(chosen({ sidIdent: 'BPK7F', starIdent: 'UPRS2C', approachIdent: 'ILS Z 08' }), 'phone')

    const afterRestart = makeStore(db)
    afterRestart.refresh()
    expect(afterRestart.current()).toMatchObject({
      sidIdent: 'BPK7F',
      starIdent: 'UPRS2C',
      approachIdent: 'ILS Z 08'
    })
  })

  it('ignores a choice when no flight is shown', () => {
    const { store, announced } = setup()
    store.set(chosen({ sidIdent: 'X' }), 'phone')
    expect(store.current()).toBeUndefined()
    expect(announced).toEqual([])
  })

  it('logs a failure to save and goes on, rather than throwing into the screen that asked', () => {
    const { db, state, flight } = setup()
    state.shownId = flight().id
    const store = new ProcedureSelectionStore({
      shownFlight: () => getLiveFlight(db, state.shownId!),
      save: () => {
        throw new Error('database is locked')
      },
      navdata: {
        listApproaches: () => [],
        getProcedureWaypoints: () => [],
        onAirportRefreshed: () => () => undefined
      }
    })
    store.refresh()
    expect(() => store.set(chosen({ sidIdent: 'X' }), 'phone')).not.toThrow()
    expect(
      vi.mocked(logger.warn).mock.calls.some((c) => String(c[0]).includes('[selection] set failed'))
    ).toBe(true)
  })
})

describe('ProcedureSelectionStore: the suggested approach', () => {
  it("suggests one when the arrival's approaches arrive after the flight started (the 2026-10-22 case), saves and announces it", () => {
    const { db, state, store, announced, flight } = setup()
    const f = flight()
    state.shownId = f.id
    store.refresh()
    expect(store.current()?.approachIdent).toBeNull()

    // The sim comes up and the airport's navdata is fetched: nothing on any screen has to be open for the approach to appear.
    state.approaches.ZJSY = ZJSY
    state.refreshed.forEach((listener) => listener('ZJSY'))
    expect(store.current()?.approachIdent).toBe('ILS X 08')
    expect(announced.at(-1)?.approachIdent).toBe('ILS X 08')
    expect(getFlight(db, f.id)?.selectedApproachIdent).toBe('ILS X 08')
  })

  it('suggests straight away when the approaches are already cached', () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    state.shownId = flight().id
    store.refresh()
    expect(store.current()?.approachIdent).toBe('ILS X 08')
  })

  it('suggests the approach the STAR leads into, with the transition that joins them', () => {
    const { db, state, store, flight } = setup()
    const f = flight()
    setSelectedProcedures(db, f.id, chosen({ starIdent: 'UPRS2C' }))
    state.starLegs = [leg('SY300'), leg('SY498')]
    state.approaches.ZJSY = ZJSY
    state.shownId = f.id
    store.refresh()
    expect(store.current()).toMatchObject({ approachIdent: 'ILS Z 08', approachTransition: 'SY498' })
  })

  it("swaps its own suggestion for the connecting approach when the STAR is chosen afterwards, but never the pilot's", () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    state.shownId = flight().id
    store.refresh()
    expect(store.current()?.approachIdent).toBe('ILS X 08')
    state.starLegs = [leg('SY498')]
    store.set(chosen({ ...store.current(), starIdent: 'UPRS2C' }), 'phone')
    expect(store.current()).toMatchObject({ approachIdent: 'ILS Z 08', approachTransition: 'SY498' })

    // The pilot picks the other one on purpose: it stays whatever the STAR ends at.
    store.set(
      chosen({ ...store.current(), approachIdent: 'ILS X 08', approachTransition: VECTORS_TRANSITION }),
      'phone'
    )
    state.starLegs = [leg('SY498')]
    store.set(chosen({ ...store.current(), starTransition: 'T1' }), 'phone')
    expect(store.current()).toMatchObject({
      approachIdent: 'ILS X 08',
      approachTransition: VECTORS_TRANSITION
    })
  })

  it('does not suggest an approach again after the pilot cleared it, on any screen', () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    state.shownId = flight().id
    store.refresh()
    expect(store.current()?.approachIdent).toBeTruthy()
    store.set(chosen({ ...store.current(), approachIdent: null, approachTransition: null }), 'phone')
    expect(store.current()?.approachIdent).toBeNull()
    state.refreshed.forEach((listener) => listener('ZJSY'))
    store.refresh()
    expect(store.current()?.approachIdent).toBeNull()
  })

  it("keeps an approach set to None on the row by another WingLog (a twin's sync) cleared, and does not suggest one again", () => {
    // Taking a choice up from the row follows the same rule as a screen's: an approach going to None is the pilot clearing it, so the
    // suggestion does not pick one again.
    const { db, state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    const f = flight()
    state.shownId = f.id
    store.refresh()
    expect(store.current()?.approachIdent).toBeTruthy()

    setSelectedProcedures(
      db,
      f.id,
      chosen({ ...store.current(), approachIdent: null, approachTransition: null })
    )
    store.refresh()

    expect(store.current()?.approachIdent).toBeNull()
    expect(getLiveFlight(db, f.id)?.selectedApproachIdent).toBeNull()
    state.refreshed.forEach((listener) => listener('ZJSY'))
    expect(store.current()?.approachIdent).toBeNull()
  })

  it('announces nothing on a refresh after it saved a choice from a screen or a suggestion: the row it wrote is its own', () => {
    // The row the store wrote is its own: a later refresh finds nothing new on it.
    const { state, store, announced, flight } = setup()
    state.approaches.ZJSY = ZJSY
    state.shownId = flight().id
    store.refresh()
    expect(store.current()?.approachIdent).toBeTruthy()
    announced.length = 0
    store.refresh()
    expect(announced).toEqual([])

    store.set(chosen({ ...store.current(), sidIdent: 'NEWSID' }), 'window')
    announced.length = 0
    store.refresh()
    expect(announced).toEqual([])
  })

  it("treats a switch to the alternate as a new airport, not a cleared approach, and suggests the alternate's", () => {
    const { state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    state.approaches.ZGSZ = [proc('ILS 33')]
    state.shownId = flight().id
    store.refresh()
    expect(store.current()?.approachIdent).toBe('ILS X 08')
    store.set(
      chosen({ ...store.current(), arrivalIcao: 'ZGSZ', approachIdent: null, approachTransition: null }),
      'phone'
    )
    expect(store.current()).toMatchObject({ arrivalIcao: 'ZGSZ', approachIdent: 'ILS 33' })
  })

  it('treats a row that changes the arrival airport and clears the approach in one sync as a new airport, not a cleared approach', () => {
    // Two writes made on the other computer before a sync arrive as one row.
    const { db, state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    state.approaches.ZGSZ = [proc('ILS 33')]
    const f = flight()
    state.shownId = f.id
    store.refresh()
    expect(store.current()?.approachIdent).toBe('ILS X 08')

    setArrIcao(db, f.id, 'ZGSZ')
    setSelectedProcedures(
      db,
      f.id,
      chosen({ ...store.current(), approachIdent: null, approachTransition: null })
    )
    store.refresh()

    expect(store.current()?.approachIdent).toBe('ILS 33')
  })

  it('suggests for the new arrival airport when a sync changes the airport and leaves the choice as it was', () => {
    const { db, state, store, flight } = setup()
    const f = flight()
    state.shownId = f.id
    store.refresh()
    expect(store.current()?.approachIdent).toBeNull()

    state.approaches.ZGSZ = [proc('ILS 33')]
    setArrIcao(db, f.id, 'ZGSZ')
    store.refresh()

    expect(store.current()?.approachIdent).toBe('ILS 33')
  })

  describe('when the arrival airport changes under the same choice', () => {
    // A free flight's destination set on the sim PC or on the Mac: the row carries the same choice and another airport.
    it('clears the STAR and the approach of the old airport and suggests an approach for the new one', () => {
      const { db, state, store, announced, flight } = setup()
      state.approaches.ZJSY = ZJSY
      state.approaches.ZGSZ = [proc('ILS 33')]
      const f = flight()
      state.shownId = f.id
      store.refresh()
      store.set(chosen({ ...store.current(), starIdent: 'UPRS2C', starTransition: 'ELNEX' }), 'window')
      expect(store.current()).toMatchObject({ starIdent: 'UPRS2C', approachIdent: 'ILS X 08' })
      announced.length = 0

      setArrIcao(db, f.id, 'ZGSZ')
      store.refresh()

      expect(store.current()).toMatchObject({
        starIdent: null,
        starTransition: null,
        approachIdent: 'ILS 33',
        approachTransition: null
      })
      expect(getFlight(db, f.id)).toMatchObject({ selectedStarIdent: null, selectedApproachIdent: 'ILS 33' })
      expect(announced.at(-1)).toMatchObject({ starIdent: null, approachIdent: 'ILS 33' })
    })

    it('does so for a STAR and an approach the pilot chose, even one the new airport also has', () => {
      const { db, state, store, flight } = setup()
      state.approaches.ZJSY = ZJSY
      state.approaches.ZGSZ = [proc('ILS Z 08'), proc('ILS 33')]
      const f = flight()
      state.shownId = f.id
      store.refresh()
      store.set(
        chosen({
          ...store.current(),
          starIdent: 'UPRS2C',
          approachIdent: 'ILS Z 08',
          approachTransition: 'SY498'
        }),
        'window'
      )

      setArrIcao(db, f.id, 'ZGSZ')
      store.refresh()

      // Cleared, then an approach suggested for the new airport (which may name the same approach): the old transition does not survive.
      expect(store.current()).toMatchObject({ starIdent: null, approachTransition: null })
      expect(store.current()?.approachIdent).not.toBeNull()
    })

    it('does so after a restart too, when the store never suggested anything itself', () => {
      const { db, state, makeStore, flight } = setup()
      state.approaches.ZJSY = ZJSY
      state.approaches.ZGSZ = [proc('ILS 33')]
      const f = flight()
      state.shownId = f.id
      setSelectedProcedures(db, f.id, chosen({ starIdent: 'UPRS2C', approachIdent: 'ILS Z 08' }))
      const restarted = makeStore()
      restarted.refresh()
      expect(restarted.current()).toMatchObject({ starIdent: 'UPRS2C', approachIdent: 'ILS Z 08' })

      setArrIcao(db, f.id, 'ZGSZ')
      restarted.refresh()

      expect(restarted.current()).toMatchObject({ starIdent: null, approachIdent: 'ILS 33' })
    })

    it('keeps a choice that arrives in the same sync as the new airport, which is the pilot’s choice for that airport', () => {
      const { db, state, store, flight } = setup()
      state.approaches.ZJSY = ZJSY
      const f = flight()
      state.shownId = f.id
      store.refresh()
      // Another computer set the star and the airport in one write.
      setArrIcao(db, f.id, 'ZGSZ')
      setSelectedProcedures(db, f.id, chosen({ ...store.current(), starIdent: 'NEWSTAR' }))
      store.refresh()
      // The row's own choice is the pilot's for the new airport as it came: this rule is for an airport changing under the same choice.
      expect(store.current()?.starIdent).toBe('NEWSTAR')
    })

    it('leaves the choice and suggests nothing when there was nothing to clear and the new airport has no approaches yet, then suggests when they come', () => {
      const { db, state, store, announced, flight } = setup()
      const f = flight()
      state.shownId = f.id
      store.refresh()
      announced.length = 0
      setArrIcao(db, f.id, 'ZGSZ')
      store.refresh()
      expect(store.current()?.approachIdent).toBeNull()
      expect(announced).toHaveLength(0)

      state.approaches.ZGSZ = [proc('ILS 33')]
      for (const listener of state.refreshed) listener('ZGSZ')
      expect(store.current()?.approachIdent).toBe('ILS 33')
    })

    it('does not count the clearing as the pilot’s None: the new airport gets a suggestion, and an airport the pilot did set to None stays without one', () => {
      const { db, state, store, flight } = setup()
      state.approaches.ZJSY = ZJSY
      state.approaches.ZGSZ = [proc('ILS 33')]
      const f = flight()
      state.shownId = f.id
      store.refresh()
      store.set(chosen({ ...store.current(), approachIdent: null, approachTransition: null }), 'window')
      expect(store.current()?.approachIdent).toBeNull()

      // To ZGSZ: a suggestion, since the pilot's None was for ZJSY.
      setArrIcao(db, f.id, 'ZGSZ')
      store.refresh()
      expect(store.current()?.approachIdent).toBe('ILS 33')
      // Back to ZJSY: the held approach (ZGSZ's) is cleared with the old airport, and ZJSY is not suggested for, as the pilot cleared it there.
      setArrIcao(db, f.id, 'ZJSY')
      store.refresh()
      expect(store.current()?.approachIdent).toBeNull()
    })
  })

  it('leaves an approach alone that is already chosen, and a flight with no arrival airport', () => {
    const { db, state, store, flight } = setup()
    state.approaches.ZJSY = ZJSY
    const chosenAlready = flight()
    setSelectedProcedures(
      db,
      chosenAlready.id,
      chosen({ approachIdent: 'ILS Z 08', approachTransition: 'OWN' })
    )
    state.shownId = chosenAlready.id
    store.refresh()
    expect(store.current()).toMatchObject({ approachIdent: 'ILS Z 08', approachTransition: 'OWN' })

    const free = flight({ arrIcao: 'ZZZZ', ofpJson: null })
    state.shownId = free.id
    store.refresh()
    expect(store.current()?.approachIdent).toBeNull()
  })

  it("ignores another airport's refresh", () => {
    const { state, store, flight } = setup()
    state.shownId = flight().id
    store.refresh()
    state.approaches.ZJSY = ZJSY
    state.refreshed.forEach((listener) => listener('EGLL'))
    expect(store.current()?.approachIdent).toBeNull()
  })
})
