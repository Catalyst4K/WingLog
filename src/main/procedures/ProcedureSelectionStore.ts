/**
 * The SID, STAR and approach chosen for the flight shown, owned by the main process (winglog-backend's
 * docs/plans/taxi-and-second-screen-robustness.md, stage 4). Before this the choice lived in the PC window and reached the main process
 * only while Track was on screen, was written to the flight only when it ended, and was never cleared between flights; a phone saw whatever
 * the window last pushed.
 *
 * Now there is one copy here: loaded from the flight's saved choice whenever the flight shown changes, and again whenever another WingLog
 * writes a different one on the flight's row (on the sim PC a twin's push, on a client a sync from the sim PC); replaced by whatever the PC window or a phone sets (last one
 * received wins), saved on the flight at every change (so a restart keeps it), and announced to every screen. The
 * suggested approach is decided here too, from the cached navdata, so it appears whichever screen is open and as soon as the airport's data
 * arrives, not when somebody opens a dialog.
 *
 * The flight shown is the one a second screen shows: the tracked flight, else the newest planned one. A plan not yet saved as a flight
 * (Dispatch's) has no copy here; it stays in the window until Fly saves it.
 */

import { EventEmitter } from 'node:events'
import { starLastIdent, suggestApproach } from '@shared/approach-suggestion'
import type { Flight, ProcedureSelection } from '@shared/ipc'
import {
  arrivalAirport,
  procedureRequests,
  selectionFromFlight,
  type ProcedureRequest
} from '@shared/procedure-selection'
import { logger } from '../logging/logger'
import { assembleFlightRoute } from '../navdata/assemble-flight-route'
import type { SimFacilitiesProvider } from '../navdata/sim-facilities-provider'

/** What the store needs from the rest of the app. */
export interface ProcedureSelectionStoreDeps {
  /** The flight shown with its saved choice, or undefined when there is none. */
  shownFlight(): Flight | undefined
  /** Saves the choice on the flight. */
  save(flightId: number, selection: ProcedureSelection): void
  navdata: Pick<SimFacilitiesProvider, 'listApproaches' | 'getProcedureWaypoints' | 'onAirportRefreshed'>
}

/** Where a change came from, for the log. */
export type SelectionSource = 'window' | 'phone' | 'twin' | 'sync'

interface Shown {
  flight: Flight
  selection: ProcedureSelection
  /** The choice the flight's row held when this store last loaded or saved it, so a different one found there later was written by someone else. */
  saved: ProcedureSelection
  /** The approach this store suggested, which a later look at the STAR may swap; one the pilot chose is never touched. */
  suggested: string | null
  /** The transition the suggested approach was suggested with. Choosing another transition for it confirms it (D4). */
  suggestedTransition: string | null
  /** The arrival airports whose approach the pilot cleared ("None"), so it isn't suggested again for them. */
  cleared: Set<string>
}

/** Most changes the suggestion makes in a row (a pick, a swap to the approach the STAR leads into, the transition that joins them). */
const MAX_SUGGESTION_STEPS = 4

const same = (a: ProcedureSelection, b: ProcedureSelection): boolean =>
  JSON.stringify(a) === JSON.stringify(b)

/** The procedure choice of the flight shown. */
export class ProcedureSelectionStore extends EventEmitter<{ changed: [ProcedureSelection | null] }> {
  private shown: Shown | null = null

  constructor(private readonly deps: ProcedureSelectionStoreDeps) {
    super()
    deps.navdata.onAirportRefreshed((icao) => this.guarded('navdata', () => this.onRefreshed(icao)))
  }

  /** @returns The choice for the flight shown, or undefined when there is none. */
  current(): ProcedureSelection | undefined {
    return this.shown?.selection
  }

  /**
   * @param flightId A flight.
   * @returns The approach (airport, name, transition) chosen for it, or null when it is not the flight shown or has none.
   */
  approachRequest(flightId: number): ProcedureRequest | null {
    const shown = this.shown
    if (!shown || shown.flight.id !== flightId) return null
    return procedureRequests(shown.flight, shown.selection).approach
  }

  /**
   * Whether the approach of the flight shown was chosen by a person (the window, a phone or a twin) and not only suggested by this store (D4,
   * winglog-backend's docs/plans/approach-phase.md, step 8). Only a chosen approach switches BeyondATC's Cleared Approach box off as a signal.
   * After a restart the row is reloaded with no memory of the suggestion, so a suggested approach then counts as chosen.
   *
   * @param flightId A flight.
   * @returns True when the flight is the one shown and its approach was not merely suggested; true too when it has no approach.
   */
  approachChosen(flightId: number): boolean {
    const shown = this.shown
    if (!shown || shown.flight.id !== flightId) return true
    return (
      shown.suggested === null ||
      shown.suggested !== shown.selection.approachIdent ||
      shown.suggestedTransition !== shown.selection.approachTransition
    )
  }

  /** @returns The id (on this computer) of the flight shown, or null when none is. */
  shownFlightId(): number | null {
    return this.shown?.flight.id ?? null
  }

  /**
   * Looks at which flight is shown. Call it whenever that may have changed: a flight planned, cancelled or deleted, tracking started,
   * stopped or finished, a twin's push was applied on the sim PC, a sync landed on a client, and at start-up. A different flight is loaded with its own saved
   * choice; the same flight takes up a choice another WingLog wrote on its row; then the suggestion runs.
   */
  refresh(): void {
    this.guarded('refresh', () => {
      const flight = this.deps.shownFlight()
      if (!flight) {
        if (this.shown) {
          this.shown = null
          this.emit('changed', null)
        }
        return
      }
      if (this.shown?.flight.id !== flight.id) {
        const selection = selectionFromFlight(flight)
        const suggested = this.loadedSuggestion(flight, selection)
        this.shown = {
          flight,
          selection,
          saved: selection,
          suggested: suggested?.ident ?? null,
          suggestedTransition: suggested?.transition ?? null,
          cleared: new Set()
        }
        this.emit('changed', selection)
      } else if (!same(selectionFromFlight(flight), this.shown.saved)) {
        // The row was written by another WingLog (a twin's push or a sync from the sim PC), not by this store: take its choice up.
        this.adopt(selectionFromFlight(flight), 'sync', flight)
      } else {
        // The same choice, but the row may carry other airports now (a changed arrival): the suggestion below must look at those.
        const arrivalChanged =
          arrivalAirport(this.shown.flight, this.shown.selection) !==
          arrivalAirport(flight, this.shown.selection)
        this.shown.flight = flight
        if (arrivalChanged) this.clearProceduresOfOldAirport()
      }
      this.suggest()
    })
  }

  /**
   * A new arrival airport on the same flight (a free flight's destination changed): the STAR, the approach and their transitions belonged to
   * the airport being left, so they clear, whether the pilot chose them or this store suggested them, and a restart or a sync changes
   * nothing about that. The clearing is saved and announced, and the suggestion that follows picks an approach for the new airport. It is
   * the same as the Procedures dialog's switch to the alternate. The clearing is not the pilot's "None": it does not add the old airport to
   * `cleared`, so the new airport still gets a suggestion, while an airport the pilot did set to "None" earlier stays without one when the
   * flight comes back to it.
   */
  private clearProceduresOfOldAirport(): void {
    const shown = this.shown
    if (!shown) return
    shown.suggested = null
    shown.suggestedTransition = null
    const held = shown.selection
    if (!held.starIdent && !held.starTransition && !held.approachIdent && !held.approachTransition) return
    const selection = {
      ...held,
      starIdent: null,
      starTransition: null,
      approachIdent: null,
      approachTransition: null
    }
    shown.selection = selection
    this.deps.save(shown.flight.id, selection)
    shown.saved = selection
    logger.info(`[selection] flight ${shown.flight.id}: ${describe(selection)} (new arrival airport)`)
    this.emit('changed', selection)
  }

  /**
   * Replaces the choice, from the PC window or a phone: saved on the flight, announced to every screen, and followed by the suggestion
   * (a transition may now join the approach to the STAR). A choice equal to the one held changes nothing, which is what stops an echo.
   * Ignored when no flight is shown.
   *
   * @param selection The new choice.
   * @param source Where it came from.
   */
  set(selection: ProcedureSelection, source: SelectionSource): void {
    this.guarded('set', () => {
      const shown = this.shown
      if (!shown || same(shown.selection, selection)) return
      this.adopt(selection, source)
      this.suggest()
    })
  }

  /**
   * Makes a choice the one held, from a screen or from the flight's row, and announces it.
   *
   * @param selection The new choice.
   * @param source Where it came from; one from the flight's row ('sync') is already saved.
   * @param flight The flight as it is now, when its row was read again: its airports may have changed with the choice.
   */
  private adopt(selection: ProcedureSelection, source: SelectionSource, flight?: Flight): void {
    const shown = this.shown
    if (!shown) return
    const before = arrivalAirport(shown.flight, shown.selection)
    const after = arrivalAirport(flight ?? shown.flight, selection)
    if (flight) shown.flight = flight
    // An approach that goes to "None" for the same airport was cleared by the pilot, so it isn't suggested again.
    if (shown.selection.approachIdent && !selection.approachIdent && before === after)
      shown.cleared.add(after)
    shown.selection = selection
    // A different approach than the one suggested was chosen by a person: it is theirs from now on, even if they later pick the suggested one.
    // Choosing another transition for the suggested approach confirms it too.
    if (
      selection.approachIdent !== shown.suggested ||
      selection.approachTransition !== shown.suggestedTransition
    )
      shown.suggested = null
    if (source !== 'sync') this.deps.save(shown.flight.id, selection)
    shown.saved = selection
    logger.info(`[selection] flight ${shown.flight.id}: ${describe(selection)} (from the ${source})`)
    this.emit('changed', selection)
  }

  /** @param icao An airport whose navdata has just been refreshed. */
  private onRefreshed(icao: string): void {
    const shown = this.shown
    if (!shown) return
    if ([shown.flight.depIcao, shown.flight.arrIcao, shown.selection.arrivalIcao].includes(icao))
      this.suggest()
  }

  /**
   * The suggestion's changes applied in turn, nothing saved or announced.
   *
   * @param flight The flight, for its airports and plan.
   * @param start The selection to start from.
   * @param cleared The arrival airports whose approach the pilot cleared.
   * @param suggestedNow The approach this store has suggested so far.
   * @returns The selection after the changes (the same object when there were none) and the approach suggested after them.
   */
  private runSuggestion(
    flight: Flight,
    start: ProcedureSelection,
    cleared: Set<string>,
    suggestedNow: string | null
  ): { selection: ProcedureSelection; suggested: string | null } {
    let selection = start
    let suggested = suggestedNow
    for (let step = 0; step < MAX_SUGGESTION_STEPS; step++) {
      const arrIcao = arrivalAirport(flight, selection)
      if (!arrIcao || arrIcao === 'ZZZZ') break
      const change = suggestApproach({
        airports: flight,
        selection,
        options: this.deps.navdata.listApproaches(arrIcao, null),
        starEnd: starLastIdent(assembleFlightRoute(flight, selection, this.deps.navdata).waypoints),
        cleared: cleared.has(arrIcao),
        suggested
      })
      if (!change) break
      selection = { ...selection, ...change.patch }
      suggested = change.suggested
    }
    return { selection, suggested }
  }

  /**
   * A flight just loaded (a new flight, or the same one after a restart): its approach counts as suggested, not chosen, when it and its
   * transition are what the suggestion picks from an empty approach (D4). Dispatch's own suggestion is saved on the flight by Fly with
   * nothing to say it was one, so this is how it is told from a choice. A pilot's pick equal to the default counts as suggested too, which only
   * lets the box count as well. With no navdata cached for the arrival nothing is suggested and the approach counts as chosen.
   *
   * @param flight The flight loaded.
   * @param selection Its saved choice.
   * @returns The approach and transition, or null when the choice is not the default.
   */
  private loadedSuggestion(
    flight: Flight,
    selection: ProcedureSelection
  ): { ident: string; transition: string | null } | null {
    if (!selection.approachIdent) return null
    const empty = { ...selection, approachIdent: null, approachTransition: null }
    const picked = this.runSuggestion(flight, empty, new Set(), null).selection
    return picked.approachIdent === selection.approachIdent &&
      picked.approachTransition === selection.approachTransition
      ? { ident: selection.approachIdent, transition: selection.approachTransition }
      : null
  }

  /** Applies the suggested approach's changes in turn, saving and announcing once if there were any. */
  private suggest(): void {
    const shown = this.shown
    if (!shown) return
    const { flight, cleared } = shown
    const { selection, suggested } = this.runSuggestion(flight, shown.selection, cleared, shown.suggested)
    if (selection === shown.selection) return
    shown.selection = selection
    shown.suggested = suggested
    shown.suggestedTransition = suggested === null ? null : selection.approachTransition
    this.deps.save(flight.id, selection)
    shown.saved = selection
    logger.info(`[selection] flight ${flight.id}: ${describe(selection)} (suggested)`)
    this.emit('changed', selection)
  }

  /**
   * Runs one step so a failure (the database, the navdata cache) is logged and goes no further: the caller is an IPC handler, a phone's
   * command or an event, and none of them should throw into the screen that asked.
   *
   * @param what What was being done, for the log.
   * @param step The step.
   */
  private guarded(what: string, step: () => void): void {
    try {
      step()
    } catch (error) {
      logger.warn(`[selection] ${what} failed:`, error)
    }
  }
}

/**
 * @param selection A choice.
 * @returns The choice as a log line says it.
 */
function describe(selection: ProcedureSelection): string {
  const part = (name: string, ident: string | null, transition?: string | null): string =>
    `${name} ${ident ?? '-'}${transition ? ` via ${transition}` : ''}`
  return [
    part('SID', selection.sidIdent, selection.sidTransition),
    part('STAR', selection.starIdent, selection.starTransition),
    part('approach', selection.approachIdent, selection.approachTransition),
    ...(selection.arrivalIcao ? [`arrival ${selection.arrivalIcao}`] : [])
  ].join(', ')
}
