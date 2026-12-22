import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { DispatchOfp, ProcedureSelection, WingLogApi } from '@shared/ipc'
import { emptyProcedureSelection, seedProcedureSelectionFromOfp } from '@shared/procedure-selection'
import { toast } from 'sonner'
import { useFlightPlan, useOrphanedFlight } from './use-app-state'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

/** A plan whose own SimBrief choice is not empty, to tell a fresh seed from none. */
const SEEDED_OFP_JSON = JSON.stringify({ general: { star_ident: 'PUCKY1' }, api_params: { destrwy: '31R' } })

const CHOSEN: ProcedureSelection = {
  departureRunway: '27R',
  sidIdent: 'BPK7F',
  sidTransition: null,
  starIdent: 'SIER7B',
  starTransition: null,
  approachIdent: 'ILS 27L',
  approachTransition: null,
  arrivalIcao: null
}

/** A fetched plan: only what the flight plan state reads. */
const OFP = { ofpId: 'OFP-1', ofpJson: '{}' } as unknown as DispatchOfp

/**
 * Installs a window.winglog that lets the test push procedure selections as the main process would, and say what it holds when the window
 * asks.
 *
 * @param held What the main process holds for the flight shown, when the window asks.
 * @returns The way to announce a selection, and what the window sent and listened to.
 */
function withWinglog(held: ProcedureSelection | null = null) {
  let announce: (selection: ProcedureSelection | null) => void = () => undefined
  const unsubscribe = vi.fn()
  const set = vi.fn().mockResolvedValue(undefined)
  window.winglog = {
    dispatchGetInProgressFlight: vi.fn().mockResolvedValue(null),
    onTrackingPoint: vi.fn(() => () => undefined),
    trackingGetProcedureSelection: vi.fn().mockResolvedValue(held),
    trackingSetProcedureSelection: set,
    onProcedureSelection: vi.fn((listener) => {
      announce = listener
      return unsubscribe
    })
  } as unknown as WingLogApi
  return { announce: (selection: ProcedureSelection | null) => announce(selection), unsubscribe, set }
}

describe('useFlightPlan: procedures chosen on a second screen', () => {
  afterEach(() => vi.restoreAllMocks())

  it('takes a selection the main process announces, so Dispatch and Track follow a phone', async () => {
    const pc = withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => pc.announce(CHOSEN))
    expect(result.current.procedureSelection).toEqual(CHOSEN)
  })

  it('ignores an announcement of nothing, and keeps the same selection (no re-render) for one it already has', async () => {
    const pc = withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => pc.announce(CHOSEN))
    const before = result.current.procedureSelection
    act(() => pc.announce(null))
    expect(result.current.procedureSelection).toBe(before)
    act(() => pc.announce({ ...CHOSEN }))
    expect(result.current.procedureSelection).toBe(before)
  })

  it('stops listening when the app goes away', async () => {
    const pc = withWinglog()
    const { unmount } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    unmount()
    expect(pc.unsubscribe).toHaveBeenCalled()
  })

  it('shows the choice the main process already holds when the window opens (a restart, or a flight chosen on a phone)', async () => {
    withWinglog(CHOSEN)
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    expect(result.current.procedureSelection).toEqual(CHOSEN)
  })
})

describe('useFlightPlan: sending a change to the main process', () => {
  afterEach(() => vi.restoreAllMocks())

  it('sends a change for the flight shown, once, and takes it as the choice', async () => {
    const pc = withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.setProcedureSelection(CHOSEN))
    expect(pc.set).toHaveBeenCalledTimes(1)
    expect(pc.set).toHaveBeenCalledWith(CHOSEN)
    expect(result.current.procedureSelection).toEqual(CHOSEN)
  })

  it('sends nothing for a change that changes nothing', async () => {
    const pc = withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.setProcedureSelection(emptyProcedureSelection()))
    expect(pc.set).not.toHaveBeenCalled()
  })

  it('chains changes made in the same moment, each built on the one before (an accepted clearance after a pick)', async () => {
    const pc = withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => {
      result.current.setProcedureSelection((prev) => ({ ...prev, sidIdent: 'BPK7F' }))
      result.current.setProcedureSelection((prev) => ({ ...prev, starIdent: 'SIER7B' }))
    })
    expect(result.current.procedureSelection).toMatchObject({ sidIdent: 'BPK7F', starIdent: 'SIER7B' })
    expect(pc.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ sidIdent: 'BPK7F', starIdent: 'SIER7B' })
    )
  })

  it("keeps a plan that is not a flight yet to itself: nothing is sent while it is drafted, and the flight shown's announcements do not change it", async () => {
    const pc = withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange(OFP))
    act(() => result.current.setProcedureSelection({ ...emptyProcedureSelection(), sidIdent: 'DRAFT1A' }))
    expect(pc.set).not.toHaveBeenCalled()
    act(() => pc.announce(CHOSEN))
    expect(result.current.procedureSelection.sidIdent).toBe('DRAFT1A')
  })

  it('keeps the procedure choice when Fly matches the same plan to the aircraft flying it (flight-447-notes step 3)', async () => {
    withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange({ ...OFP, matchedAircraftId: null }))
    act(() => result.current.setProcedureSelection({ ...emptyProcedureSelection(), sidIdent: 'DRAFT1A' }))
    act(() => result.current.onDispatchOfpChange({ ...OFP, matchedAircraftId: 2 }))
    expect(result.current.procedureSelection.sidIdent).toBe('DRAFT1A')
    expect(result.current.dispatchOfp?.matchedAircraftId).toBe(2)
  })

  it('sends changes once the plan has been turned into a flight, and follows the flight shown again', async () => {
    const pc = withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange(OFP))
    act(() => result.current.setProcedureSelection({ ...emptyProcedureSelection(), sidIdent: 'DRAFT1A' }))
    // Fly: the plan is saved as a flight.
    act(() => result.current.setDispatchedOfpId(OFP.ofpId))
    await act(async () => undefined)
    act(() => result.current.setProcedureSelection({ ...emptyProcedureSelection(), sidIdent: 'SAVED2B' }))
    expect(pc.set).toHaveBeenCalledWith(expect.objectContaining({ sidIdent: 'SAVED2B' }))
    act(() => pc.announce(CHOSEN))
    expect(result.current.procedureSelection).toEqual(CHOSEN)
  })

  it('reports a failure to send and shows the choice that is really held again, rather than one nobody heard (a Mac whose link to the sim PC is down)', async () => {
    const pc = withWinglog()
    const logged = vi.fn().mockResolvedValue(undefined)
    window.winglog.appLogRendererError = logged
    pc.set.mockRejectedValue(new Error('Not connected'))
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    const before = result.current.procedureSelection
    act(() => result.current.setProcedureSelection(CHOSEN))
    expect(result.current.procedureSelection).toEqual(CHOSEN)
    await act(async () => undefined)
    expect(result.current.procedureSelection).toEqual(before)
    expect(logged).toHaveBeenCalledWith('App trackingSetProcedureSelection', 'Not connected')
    // And told to the pilot: the message is the one the main process wrote in their language.
    expect(toast.error).toHaveBeenCalledWith('Not connected')
  })

  it('keeps a newer choice when an older one fails to send', async () => {
    const pc = withWinglog()
    pc.set.mockRejectedValueOnce(new Error('Not connected'))
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.setProcedureSelection(CHOSEN))
    act(() => result.current.setProcedureSelection({ ...CHOSEN, sidIdent: 'NEWER1A' }))
    await act(async () => undefined)
    expect(result.current.procedureSelection.sidIdent).toBe('NEWER1A')
  })
})

describe('useFlightPlan: a flight that reaches this computer after the window opened (the Mac twin)', () => {
  afterEach(() => vi.restoreAllMocks())

  const FLIGHT = { id: 7, ofpId: 'OFP-PC', status: 'active', ofpJson: '{}' }
  const SYNCED_OFP = { ofpId: 'OFP-PC', ofpJson: '{}' } as unknown as DispatchOfp

  /**
   * A window.winglog whose database has no flight in progress when the window opens, and one after a sync, as a twin's has when the flight is
   * dispatched on the sim PC.
   *
   * @returns Calls to make the sync land, and the in-progress query.
   */
  function withTwin() {
    let dataChanged: () => void = () => undefined
    const inProgress = vi.fn().mockResolvedValue(null)
    window.winglog = {
      dispatchGetInProgressFlight: inProgress,
      onTrackingPoint: vi.fn(() => () => undefined),
      trackingGetProcedureSelection: vi.fn().mockResolvedValue(null),
      trackingSetProcedureSelection: vi.fn().mockResolvedValue(undefined),
      onProcedureSelection: vi.fn(() => () => undefined),
      onDataChanged: vi.fn((listener: () => void) => {
        dataChanged = listener
        return () => undefined
      })
    } as unknown as WingLogApi
    return {
      inProgress,
      syncLands: async () => {
        inProgress.mockResolvedValue({ flight: FLIGHT, ofp: SYNCED_OFP })
        await act(async () => dataChanged())
      }
    }
  }

  it('shows the flight Dispatch had nothing for when the window opened, once a sync brings it in', async () => {
    const twin = withTwin()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    expect(result.current.dispatchOfp).toBeNull()
    await twin.syncLands()
    expect(result.current.dispatchOfp?.ofpId).toBe('OFP-PC')
    expect(result.current.dispatchedOfpId).toBe('OFP-PC')
  })

  it('leaves a plan that is being drafted here alone when a sync lands', async () => {
    const twin = withTwin()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange(OFP))
    await twin.syncLands()
    expect(result.current.dispatchOfp?.ofpId).toBe('OFP-1')
  })
})

describe('useFlightPlan: the flight shown is ended by another WingLog', () => {
  afterEach(() => vi.restoreAllMocks())

  it('clears the plan and the choice when the flight in progress is gone after a sync or a twin command (a Mac pressing Cancel)', async () => {
    let dataChanged: () => void = () => undefined
    const flight = { id: 7, ofpId: 'OFP-PC', status: 'active', ofpJson: '{}' }
    const inProgress = vi.fn().mockResolvedValue({ flight, ofp: { ofpId: 'OFP-PC', ofpJson: '{}' } })
    window.winglog = {
      dispatchGetInProgressFlight: inProgress,
      onTrackingPoint: vi.fn(() => () => undefined),
      trackingGetProcedureSelection: vi.fn().mockResolvedValue(null),
      trackingSetProcedureSelection: vi.fn().mockResolvedValue(undefined),
      onProcedureSelection: vi.fn(() => () => undefined),
      onDataChanged: vi.fn((listener: () => void) => {
        dataChanged = listener
        return () => undefined
      })
    } as unknown as WingLogApi
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    expect(result.current.dispatchOfp?.ofpId).toBe('OFP-PC')
    inProgress.mockResolvedValue(null)
    await act(async () => dataChanged())
    expect(result.current.dispatchOfp).toBeNull()
    expect(result.current.dispatchedOfpId).toBeNull()
  })
})

describe('useFlightPlan: whether the flight’s choice has been read', () => {
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['answered', () => Promise.resolve(null)],
    ['refused', () => Promise.reject(new Error('no link'))]
  ])('says so only once the question is %s', async (_how, answer) => {
    window.winglog = {
      dispatchGetInProgressFlight: vi.fn().mockResolvedValue(null),
      onTrackingPoint: vi.fn(() => () => undefined),
      trackingGetProcedureSelection: vi.fn(answer),
      onProcedureSelection: vi.fn(() => () => undefined),
      onDataChanged: vi.fn(() => () => undefined),
      appLogRendererError: vi.fn().mockResolvedValue(undefined)
    } as unknown as WingLogApi
    const { result } = renderHook(() => useFlightPlan())
    expect(result.current.selectionRead).toBe(false)
    await act(async () => undefined)
    expect(result.current.selectionRead).toBe(true)
  })
})

describe('useFlightPlan: a sync or twin command while a flight is already shown', () => {
  afterEach(() => vi.restoreAllMocks())

  const FLIGHT = { id: 7, ofpId: 'OFP-PC', status: 'active', ofpJson: '{}' }
  const OTHER_FLIGHT = { id: 8, ofpId: 'OFP-NEW', status: 'planned', ofpJson: '{}' }

  /**
   * A window.winglog with a flight in progress when the window opens, and the means to say what the database holds after the next sync.
   *
   * @returns The in-progress query, the selection query, and a call that makes a sync land.
   */
  function withFlightShown() {
    let dataChanged: () => void = () => undefined
    const inProgress = vi.fn().mockResolvedValue({ flight: FLIGHT, ofp: { ofpId: 'OFP-PC', ofpJson: '{}' } })
    window.winglog = {
      dispatchGetInProgressFlight: inProgress,
      onTrackingPoint: vi.fn(() => () => undefined),
      trackingGetProcedureSelection: vi.fn().mockResolvedValue(null),
      trackingSetProcedureSelection: vi.fn().mockResolvedValue(undefined),
      onProcedureSelection: vi.fn(() => () => undefined),
      onDataChanged: vi.fn((listener: () => void) => {
        dataChanged = listener
        return () => undefined
      })
    } as unknown as WingLogApi
    return { inProgress, syncLands: () => act(async () => dataChanged()) }
  }

  it('shows the flight’s plan again when a plan not yet flown, shown over it, is discarded', async () => {
    const world = withFlightShown()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange({ ofpId: 'DRAFT', ofpJson: '{}' } as DispatchOfp))
    // A sync meanwhile leaves the draft alone.
    await world.syncLands()
    expect(result.current.dispatchOfp?.ofpId).toBe('DRAFT')

    await act(async () => result.current.onDiscardPlan())

    expect(result.current.dispatchOfp?.ofpId).toBe('OFP-PC')
    expect(result.current.dispatchedOfpId).toBe('OFP-PC')
  })

  it('brings the flight’s plan and procedures back when a new draft replaces a plan drafted over it', async () => {
    withFlightShown()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange({ ofpId: 'DRAFT', ofpJson: '{}' } as DispatchOfp))
    vi.mocked(window.winglog.trackingGetProcedureSelection).mockResolvedValue(CHOSEN)
    const route = { depIcao: 'EGLL', arrIcao: 'EGCC' }

    await act(async () => result.current.startDraft({ route }))

    expect(result.current.dispatchOfp?.ofpId).toBe('OFP-PC')
    expect(result.current.dispatchedOfpId).toBe('OFP-PC')
    expect(result.current.procedureSelection).toEqual(CHOSEN)
    expect(result.current.draftRoute).toEqual(route)
  })

  it('shows the choice held for the flight after a discard, over the older one on its row', async () => {
    withFlightShown()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange({ ofpId: 'DRAFT', ofpJson: '{}' } as DispatchOfp))
    vi.mocked(window.winglog.trackingGetProcedureSelection).mockResolvedValue(CHOSEN)

    await act(async () => result.current.onDiscardPlan())

    expect(result.current.procedureSelection).toEqual(CHOSEN)
  })

  it('takes a plan that arrives after the flight ended as a new one, though it was the one shown when asked for', async () => {
    withFlightShown()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.setProcedureSelection(CHOSEN))
    // The handler a fetch holds on to: the one from the render the pilot clicked in.
    const arrives = result.current.onDispatchOfpChange
    act(() => result.current.onFlightEnded())

    act(() => arrives({ ofpId: 'OFP-PC', ofpJson: SEEDED_OFP_JSON } as DispatchOfp))

    expect(result.current.procedureSelection).toEqual(seedProcedureSelectionFromOfp(SEEDED_OFP_JSON))
    expect(result.current.procedureSelection).not.toEqual(emptyProcedureSelection())
  })

  it('leaves Dispatch empty when a plan is discarded and no flight is going', async () => {
    const world = withFlightShown()
    world.inProgress.mockResolvedValue(null)
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange({ ofpId: 'DRAFT', ofpJson: '{}' } as DispatchOfp))

    await act(async () => result.current.onDiscardPlan())

    expect(result.current.dispatchOfp).toBeNull()
  })

  it('leaves the shown flight and its choice alone when a sync finds the same flight in progress', async () => {
    const world = withFlightShown()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.setProcedureSelection(CHOSEN))
    const shown = result.current.dispatchOfp
    world.inProgress.mockClear()
    await world.syncLands()
    expect(world.inProgress).toHaveBeenCalled()
    expect(result.current.dispatchOfp).toBe(shown)
    expect(result.current.procedureSelection).toEqual(CHOSEN)
  })

  it("replaces the flight shown with a different one a sync brings in (a twin's Fly, seen on the sim PC)", async () => {
    const world = withFlightShown()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    world.inProgress.mockResolvedValue({ flight: OTHER_FLIGHT, ofp: { ofpId: 'OFP-NEW', ofpJson: '{}' } })
    await world.syncLands()
    expect(result.current.dispatchOfp?.ofpId).toBe('OFP-NEW')
    expect(result.current.dispatchedOfpId).toBe('OFP-NEW')
  })
})

describe('useFlightPlan: a plan for the next leg when the flight in progress ends', () => {
  const NEXT = { ofpId: 'OFP-NEXT', ofpJson: SEEDED_OFP_JSON } as DispatchOfp

  /**
   * A flight shown as in progress, with a plan for the next leg fetched over it and a procedure chosen for that plan.
   *
   * @returns The hook's result, and the way to send the flight's shutdown point.
   */
  async function flyingWithANextPlan() {
    let point: (value: unknown) => void = () => undefined
    window.winglog = {
      dispatchGetInProgressFlight: vi.fn().mockResolvedValue({
        flight: { id: 7, ofpId: 'OFP-PC', status: 'active', ofpJson: '{}' },
        ofp: { ofpId: 'OFP-PC', ofpJson: '{}' }
      }),
      onTrackingPoint: vi.fn((listener) => {
        point = listener
        return () => undefined
      }),
      trackingGetProcedureSelection: vi.fn().mockResolvedValue(null),
      trackingSetProcedureSelection: vi.fn().mockResolvedValue(undefined),
      onProcedureSelection: vi.fn(() => () => undefined),
      onDataChanged: vi.fn(() => () => undefined)
    } as unknown as WingLogApi
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange(NEXT))
    act(() => result.current.setProcedureSelection({ ...emptyProcedureSelection(), sidIdent: 'NEXT1A' }))
    return { result, shutdown: () => act(() => point({ flightId: 7, phase: 'shutdown' })) }
  }

  it.each([
    ['finishes itself at shutdown', 'shutdown'],
    ['is cancelled or finished by hand', 'button']
  ])('keeps it, with its procedures, when the flight %s', async (_how, way) => {
    const { result, shutdown } = await flyingWithANextPlan()
    if (way === 'shutdown') shutdown()
    else act(() => result.current.onFlightEnded())
    expect(result.current.unflownOfp).toEqual(NEXT)
    expect(result.current.procedureSelection.sidIdent).toBe('NEXT1A')
    expect(result.current.dispatchedOfpId).toBeNull()
  })

  it('clears the plan, so the next one can be flown, when the plan shown is the flight that ended', async () => {
    const { result, shutdown } = await flyingWithANextPlan()
    await act(async () => result.current.onDiscardPlan())
    expect(result.current.dispatchOfp?.ofpId).toBe('OFP-PC')
    shutdown()
    expect(result.current.dispatchOfp).toBeNull()
    expect(result.current.dispatchedOfpId).toBeNull()
    expect(result.current.procedureSelection).toEqual(emptyProcedureSelection())
  })
})

describe('useFlightPlan: a plan for the next leg has a choice of its own', () => {
  afterEach(() => vi.restoreAllMocks())

  const DRAFT = { ofpId: 'OFP-NEXT', ofpJson: SEEDED_OFP_JSON } as DispatchOfp

  /**
   * A flight in progress, with a plan for the next leg fetched over it.
   *
   * @returns The hook's result, and what the window sent and is told.
   */
  async function flyingWithADraft() {
    const pc = withWinglog(CHOSEN)
    window.winglog.dispatchGetInProgressFlight = vi.fn().mockResolvedValue({
      flight: { id: 7, ofpId: 'OFP-PC', status: 'active', ofpJson: '{}' },
      ofp: { ofpId: 'OFP-PC', ofpJson: '{}' }
    })
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange(DRAFT))
    return { result, pc }
  }

  it('shows the plan its own, and keeps the flight’s choice for Track', async () => {
    const { result } = await flyingWithADraft()
    expect(result.current.procedureSelection).toEqual(seedProcedureSelectionFromOfp(SEEDED_OFP_JSON))
    expect(result.current.flightSelection).toEqual(CHOSEN)
    expect(result.current.liveSelection).toEqual(CHOSEN)
  })

  it('sends a change made on Track, or by an ATC clearance, for the flight, and leaves the plan’s alone', async () => {
    const { result, pc } = await flyingWithADraft()
    act(() => result.current.setFlightSelection((prev) => ({ ...prev, approachIdent: 'ILS 09' })))
    act(() => result.current.setLiveSelection((prev) => ({ ...prev, starIdent: 'ATC1A' })))
    expect(pc.set).toHaveBeenLastCalledWith({ ...CHOSEN, approachIdent: 'ILS 09', starIdent: 'ATC1A' })
    expect(result.current.procedureSelection).toEqual(seedProcedureSelectionFromOfp(SEEDED_OFP_JSON))
  })

  it('follows a phone for the flight while the plan is drafted', async () => {
    const { result, pc } = await flyingWithADraft()
    act(() => pc.announce({ ...CHOSEN, sidIdent: 'PHONE1A' }))
    expect(result.current.flightSelection.sidIdent).toBe('PHONE1A')
    expect(result.current.procedureSelection.sidIdent).not.toBe('PHONE1A')
  })

  it('gives the flight the plan’s choice once Fly saves it', async () => {
    const { result } = await flyingWithADraft()
    act(() => result.current.setProcedureSelection((prev) => ({ ...prev, sidIdent: 'NEXT1A' })))
    act(() => result.current.setDispatchedOfpId(DRAFT.ofpId))
    expect(result.current.flightSelection.sidIdent).toBe('NEXT1A')
    expect(result.current.procedureSelection.sidIdent).toBe('NEXT1A')
  })

  it('takes an ATC clearance for the plan while nothing has been flown', async () => {
    const pc = withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange(DRAFT))
    act(() => result.current.setLiveSelection((prev) => ({ ...prev, sidIdent: 'ATC1A' })))
    expect(result.current.liveSelection.sidIdent).toBe('ATC1A')
    expect(result.current.procedureSelection.sidIdent).toBe('ATC1A')
    expect(pc.set).not.toHaveBeenCalled()
  })
})

describe('useFlightPlan: whether there is a flight is the main process’s to say', () => {
  afterEach(() => vi.restoreAllMocks())

  const DRAFT = { ofpId: 'OFP-NEXT', ofpJson: '{}' } as DispatchOfp
  const PICK = (prev: ProcedureSelection): ProcedureSelection => ({ ...prev, starIdent: 'ATC1A' })

  /**
   * A window with a plan drafted and, as far as its own plan goes, no flight.
   *
   * @returns The hook's result and the main process's side.
   */
  async function drafting() {
    const pc = withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    await act(async () => undefined)
    act(() => result.current.onDispatchOfpChange(DRAFT))
    return { result, pc }
  }

  it('gives a clearance to a free flight, or a sim PC’s flight, that the window has no plan of', async () => {
    const { result, pc } = await drafting()
    act(() => pc.announce(emptyProcedureSelection()))
    act(() => result.current.setLiveSelection(PICK))
    expect(pc.set).toHaveBeenCalledWith(expect.objectContaining({ starIdent: 'ATC1A' }))
    expect(result.current.procedureSelection.starIdent).toBeNull()
  })

  it('gives it to the plan once the flight is ended somewhere else', async () => {
    const { result, pc } = await drafting()
    act(() => pc.announce(CHOSEN))
    act(() => pc.announce(null))
    act(() => result.current.setLiveSelection(PICK))
    expect(pc.set).not.toHaveBeenCalled()
    expect(result.current.procedureSelection.starIdent).toBe('ATC1A')
  })

  it('takes what the main process holds after Fly, such as the approach it suggested', async () => {
    const { result } = await drafting()
    const held = { ...emptyProcedureSelection(), approachIdent: 'ILS 09' }
    vi.mocked(window.winglog.trackingGetProcedureSelection).mockResolvedValue(held)
    await act(async () => result.current.setDispatchedOfpId(DRAFT.ofpId))
    expect(result.current.flightSelection).toEqual(held)
    expect(result.current.procedureSelection).toEqual(held)
  })

  it('shows the choice of another planned flight when one remains after the flight ends', async () => {
    const { result } = await drafting()
    vi.mocked(window.winglog.trackingGetProcedureSelection).mockResolvedValue(CHOSEN)
    await act(async () => result.current.onFlightEnded())
    expect(result.current.flightSelection).toEqual(CHOSEN)
  })

  it('forgets the choice of a leftover flight discarded at start', async () => {
    withWinglog(CHOSEN)
    const orphan = { id: 7, ofpId: 'OFP-PC', status: 'active', ofpJson: '{}' }
    window.winglog.dispatchGetInProgressFlight = vi
      .fn()
      .mockResolvedValue({ flight: orphan, ofp: { ofpId: 'OFP-PC', ofpJson: '{}' } })
    window.winglog.trackingGetOrphanedFlight = vi.fn().mockResolvedValue(orphan)
    window.winglog.trackingDiscardOrphaned = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() => {
      const plan = useFlightPlan()
      return { plan, prompt: useOrphanedFlight(plan, () => undefined) }
    })
    await act(async () => undefined)
    vi.mocked(window.winglog.trackingGetProcedureSelection).mockResolvedValue(null)

    await act(async () => result.current.prompt.onDiscard())

    expect(result.current.plan.dispatchOfp).toBeNull()
    expect(result.current.plan.liveSelection).toEqual(emptyProcedureSelection())
  })
})

describe('useFlightPlan: starting a draft', () => {
  const route = { depIcao: 'EGLL', arrIcao: 'EGCC' }

  it('replaces a plan not yet flown', async () => {
    withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    // The window's first read of the flight in progress answers before the pilot does anything.
    await act(async () => {})
    await act(async () => result.current.onDispatchOfpChange(OFP))
    expect(result.current.hasDraft).toBe(true)
    expect(result.current.unflownOfp).toEqual(OFP)
    await act(async () => result.current.startDraft({ route }))
    expect(result.current.dispatchOfp).toBeNull()
    expect(result.current.unflownOfp).toBeNull()
    expect(result.current.draftRoute).toEqual(route)
    act(() => result.current.clearDraftRoute())
    expect(result.current.hasDraft).toBe(false)
  })

  it('keeps the plan and procedures of a flight in progress', async () => {
    withWinglog()
    const { result } = renderHook(() => useFlightPlan())
    // The window's first read of the flight in progress answers before the pilot does anything.
    await act(async () => {})
    await act(async () => {
      result.current.onDispatchOfpChange(OFP)
      result.current.setDispatchedOfpId(OFP.ofpId)
    })
    await act(async () => result.current.setProcedureSelection(CHOSEN))
    expect(result.current.hasDraft).toBe(false)
    expect(result.current.unflownOfp).toBeNull()
    await act(async () => result.current.startDraft({ route }))
    expect(result.current.dispatchOfp).toEqual(OFP)
    expect(result.current.procedureSelection).toEqual(CHOSEN)
    expect(result.current.draftRoute).toEqual(route)
  })
})
