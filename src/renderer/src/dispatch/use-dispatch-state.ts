/**
 * The Dispatch tab's state: the lists it loads once (fleet, last-parked stands, fleet stats, past
 * flights) and the "Plan a flight" form. DispatchView calls these in this order.
 */

import { winglogApi } from '../data/winglog-api'
import { isRetired } from '@shared/aircraft'
import { useDataChanged } from '../app/use-data-changed'
import { useEffect, useState } from 'react'
import {
  defaultDispatchOptions,
  dispatchOptionsToUrlParams,
  type DispatchOptions
} from '@shared/dispatch-options'
import type {
  Aircraft,
  AircraftLastParked,
  DispatchOfp,
  DispatchOpenSimBriefParams,
  FleetStats,
  LogbookFlight,
  NewFlight,
  ProcedureSelection
} from '@shared/ipc'
import { defaultDepartureTime, toSimBriefDeparture } from '../dispatch-time'
import { runAsync } from '../report-error'

/** What Dispatch loads when the tab opens. */
export interface DispatchLists {
  aircraft: Aircraft[]
  setAircraft: React.Dispatch<React.SetStateAction<Aircraft[]>>
  lastParked: AircraftLastParked[]
  fleetStats: FleetStats[]
  pastFlights: LogbookFlight[]
  generationAvailable: boolean
}

/**
 * Loads the fleet (not retired), the last-parked stands, the fleet stats, whether SimBrief
 * generation is available, and the past flights, once on mount.
 *
 * @returns The lists, and a setter for the fleet (a saved airframe updates one aircraft).
 */
export function useDispatchLists(): DispatchLists {
  const [aircraft, setAircraft] = useState<Aircraft[]>([])
  const [lastParked, setLastParked] = useState<AircraftLastParked[]>([])
  const [fleetStats, setFleetStats] = useState<FleetStats[]>([])
  const [pastFlights, setPastFlights] = useState<LogbookFlight[]>([])
  const [generationAvailable, setGenerationAvailable] = useState(false)

  const loadLists = (): void => {
    runAsync(
      'DispatchView aircraftList',
      winglogApi()
        .aircraftList()
        .then((list) => setAircraft(list.filter((a) => !isRetired(a))))
    )
    runAsync('DispatchView fleetListLastParked', winglogApi().fleetListLastParked().then(setLastParked))
    runAsync('DispatchView logbookFleetStats', winglogApi().logbookFleetStats().then(setFleetStats))
    runAsync('DispatchView flightList', winglogApi().flightList().then(setPastFlights))
  }
  // After a sync with the sim PC brings in aircraft or flights, the lists are read again.
  useDataChanged(loadLists)

  useEffect(() => {
    // Retired aircraft (replacedByAircraftId set — docs/plans/aircraft-replacement.md) have
    // no flights of their own left and shouldn't be offered anywhere an aircraft is picked.
    runAsync(
      'DispatchView aircraftList',
      winglogApi()
        .aircraftList()
        .then((list) => setAircraft(list.filter((a) => !isRetired(a))))
    )
    // Without it, Dispatch just shows no last-parked hint.
    runAsync('DispatchView fleetListLastParked', winglogApi().fleetListLastParked().then(setLastParked))
    runAsync('DispatchView logbookFleetStats', winglogApi().logbookFleetStats().then(setFleetStats))
    runAsync(
      'DispatchView dispatchGenerationAvailable',
      winglogApi().dispatchGenerationAvailable().then(setGenerationAvailable)
    )
    // Source list for the advanced dialog's "Load settings from a previous flight" —
    // flightList already returns newest-first (docs/decisions.md).
    runAsync('DispatchView flightList', winglogApi().flightList().then(setPastFlights))
  }, [])

  return { aircraft, setAircraft, lastParked, fleetStats, pastFlights, generationAvailable }
}

import type { ScheduleDispatch } from '@shared/ipc'
import type { DraftRoute } from '../app/use-app-state'

/** The "Plan a flight" form. */
export interface PlanForm {
  planAircraftId: number | null
  depIcao: string
  setDepIcao: (icao: string) => void
  destIcao: string
  setDestIcao: (icao: string) => void
  airlineIcao: string
  setAirlineIcao: (icao: string) => void
  flightNumber: string
  setFlightNumber: (flightNumber: string) => void
  departureUtc: Date | null
  setDepartureUtc: (departure: Date | null) => void
  dispatchOptions: DispatchOptions
  setDispatchOptions: (options: DispatchOptions) => void
  /** Picks the aircraft and prefills departure, airline and time from it. */
  chooseAircraft: (id: number, aircraft: Aircraft[], fleetStats: FleetStats[]) => void
  /** Clears the form after a plan is flown. */
  reset: () => void
}

/**
 * The "Plan a flight" form's fields.
 *
 * @param scheduled An optional scheduled flight to prefill.
 * @param route An optional suggested route to prefill, when there is no scheduled flight.
 * @returns The fields, their setters, and the prefill and reset actions.
 */
export function usePlanForm(scheduled?: ScheduleDispatch | null, route?: DraftRoute | null): PlanForm {
  // Kept from the first render: the app forgets the route once Dispatch has taken it.
  const [suggested] = useState<DraftRoute>(route ?? { depIcao: '', arrIcao: '' })
  const [planAircraftId, setPlanAircraftId] = useState<number | null>(scheduled?.flight.aircraftId ?? null)
  const [depIcao, setDepIcao] = useState(scheduled?.flight.depIcao ?? suggested.depIcao)
  const [destIcao, setDestIcao] = useState(scheduled?.flight.arrIcao ?? suggested.arrIcao)
  // Airline ICAO prefills from the selected aircraft's operatorIcao but stays editable —
  // an aircraft with a free-typed operator (no code resolved) leaves this blank rather
  // than blocking the flight-number field entirely.
  const [airlineIcao, setAirlineIcao] = useState(scheduled?.operatorIcao ?? '')
  const [flightNumber, setFlightNumber] = useState(scheduled?.flight.flightNumber ?? '')
  // Defaulted once, on aircraft selection, per dispatch-time.ts's own doc comment — not
  // re-derived on every render, or the value would silently drift under the user while
  // they fill in the rest of the form.
  const [departureUtc, setDepartureUtc] = useState<Date | null>(
    scheduled ? new Date(scheduled.flight.scheduledOutUtc) : null
  )
  const [dispatchOptions, setDispatchOptions] = useState<DispatchOptions>(defaultDispatchOptions())

  function chooseAircraft(id: number, aircraft: Aircraft[], fleetStats: FleetStats[]): void {
    setPlanAircraftId(id)
    const selected = aircraft.find((a) => a.id === id)
    // Same fallback as the Fleet detail page's "Current airport": stored currentIcao
    // first, then the last completed flight's arrival airport — most of an imported
    // fleet has no currentIcao set (CSV import deliberately doesn't backfill it) but
    // does have real flight history to derive a location from.
    const lastArrIcao = fleetStats.find((s) => s.aircraftId === id)?.lastArrIcao
    setDepIcao(selected?.currentIcao ?? lastArrIcao ?? suggested.depIcao)
    setAirlineIcao(selected?.operatorIcao ?? '')
    setDepartureUtc(defaultDepartureTime(new Date()))
  }

  function reset(): void {
    setPlanAircraftId(null)
    setDepIcao('')
    setDestIcao('')
    setAirlineIcao('')
    setFlightNumber('')
    setDepartureUtc(null)
    setDispatchOptions(defaultDispatchOptions())
  }

  return {
    planAircraftId,
    depIcao,
    setDepIcao,
    destIcao,
    setDestIcao,
    airlineIcao,
    setAirlineIcao,
    flightNumber,
    setFlightNumber,
    departureUtc,
    setDepartureUtc,
    dispatchOptions,
    setDispatchOptions,
    chooseAircraft,
    reset
  }
}

/**
 * The SimBrief request for the planned flight, shared by "Plan on SimBrief" and "Generate".
 *
 * @param form The plan form.
 * @param selected The aircraft chosen in it.
 * @returns The request.
 */
export function planRequest(form: PlanForm, selected: Aircraft): DispatchOpenSimBriefParams {
  return {
    origIcao: form.depIcao,
    destIcao: form.destIcao,
    icaoType: selected.icaoType,
    simbriefAirframeId: selected.simbriefAirframeId,
    simbriefType: selected.simbriefType,
    airlineIcao: form.airlineIcao || null,
    flightNumber: form.flightNumber || null,
    departure: form.departureUtc ? toSimBriefDeparture(form.departureUtc) : null,
    extra: dispatchOptionsToUrlParams(form.dispatchOptions)
  }
}

/**
 * The scheduled flight a new flight is linked to. The row is read again, since it may have been edited or deleted on the Schedule after
 * Fly now: a row that no longer says this aircraft and route is left alone, and the flight is planned without it.
 *
 * @param uuid The row Fly now filled Dispatch from, if any.
 * @param input The flight about to be planned.
 * @returns The row's uuid, when it still matches.
 */
export async function scheduledUuidFor(
  uuid: string | undefined,
  input: NewFlight
): Promise<string | undefined> {
  if (!uuid) return undefined
  const row = (await winglogApi().scheduleList()).find((scheduled) => scheduled.uuid === uuid)
  const matches =
    row?.state === 'fly-now' &&
    row.aircraftId === input.aircraftId &&
    row.depIcao === input.depIcao &&
    row.arrIcao === input.arrIcao
  return matches ? uuid : undefined
}

/**
 * The planned flight to create from an OFP, its aircraft and the procedure selection.
 *
 * @param ofp The OFP.
 * @param aircraftId The fleet aircraft flying it.
 * @param selection The chosen runway and procedures.
 * @returns The flightCreate parameters.
 */
export function flightFromOfp(
  ofp: DispatchOfp,
  aircraftId: number,
  selection: ProcedureSelection
): NewFlight {
  return {
    aircraftId,
    flightNumber: ofp.flightNumber,
    depIcao: ofp.depIcao,
    arrIcao: ofp.arrIcao,
    altnIcao: ofp.altnIcao,
    routeString: ofp.routeString,
    cruiseAltM: ofp.cruiseAltM,
    schedOutUtc: ofp.schedOutUtc,
    schedInUtc: ofp.schedInUtc,
    fuelPlannedKg: ofp.fuelPlannedKg,
    pax: ofp.pax,
    cargoKg: ofp.cargoKg,
    zfwKg: ofp.zfwKg,
    towKg: ofp.towKg,
    ldwKg: ofp.ldwKg,
    ofpId: ofp.ofpId,
    ofpJson: ofp.ofpJson,
    selectedDepartureRunway: selection.departureRunway,
    selectedSidIdent: selection.sidIdent,
    selectedSidTransition: selection.sidTransition,
    selectedStarIdent: selection.starIdent,
    selectedStarTransition: selection.starTransition,
    selectedApproachIdent: selection.approachIdent,
    selectedApproachTransition: selection.approachTransition,
    selectedArrivalIcao: selection.arrivalIcao
  }
}
