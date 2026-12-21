/** SimBrief's own answer for the plan below, as the flight stores it and Dispatch reads it back. Only what the parser needs. */
const RAW_OFP = {
  fetch: { status: 'Success' },
  params: { request_id: 'e2e-discard', units: 'kgs' },
  origin: { icao_code: 'EGLL' },
  destination: { icao_code: 'EDDF' },
  general: { icao_airline: 'BAW', flight_number: '32', route: 'DCT', initial_altitude: '33000' },
  aircraft: { icaocode: 'A320', reg: 'G-DISP' },
  weights: { pax_count: '100', cargo: '0', est_zfw: '55000', est_tow: '61000', est_ldw: '57000' },
  fuel: { plan_ramp: '6000' },
  times: { sched_out: '1787860800', sched_in: '1787868000' }
}

/** A fetched plan, as the fetch handler would hand it to the window. */
export const PLAN = {
  ofpId: 'e2e-discard',
  airac: null,
  aircraftIcaoType: 'A320',
  aircraftRegistration: 'G-DISP',
  flightNumber: 'BAW32',
  depIcao: 'EGLL',
  arrIcao: 'EDDF',
  altnIcao: null,
  routeString: 'DCT',
  cruiseAltM: 10000,
  schedOutUtc: '2026-09-14T21:25:00.000Z',
  schedInUtc: '2026-09-14T23:00:00.000Z',
  fuelPlannedKg: 6000,
  pax: 100,
  cargoKg: 0,
  zfwKg: 55000,
  towKg: 61000,
  ldwKg: 57000,
  costIndex: 20,
  waypoints: [],
  stepClimbs: [],
  ofpJson: JSON.stringify(RAW_OFP),
  simbriefIsCustom: false,
  simbriefInternalId: null
}
