import { describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createDb } from '../db/client'
import { createAirline, deleteAirline } from '../db/airline-repo'
import { createAircraft } from '../db/aircraft-repo'
import { createFlight, getFlightUuidById, recordOn } from '../db/flight-repo'
import { flightForDevice, lanFlightKey, lanFlightSnapshot } from './lan-flight'

function freshDb() {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  return db
}

describe('lanFlightSnapshot', () => {
  it('is null when nothing is being tracked', () => {
    expect(lanFlightSnapshot(freshDb(), undefined)).toBeNull()
  })

  it('is null for a flight that no longer exists', () => {
    expect(lanFlightSnapshot(freshDb(), 999)).toBeNull()
  })

  it('previews the newest planned flight when nothing is being tracked, and the tracked one otherwise', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const older = createFlight(db, { aircraftId, depIcao: 'WSSS', arrIcao: 'EGLL' })
    const newer = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'WSSS', flightNumber: 'SIA322' })
    expect(lanFlightSnapshot(db, undefined)?.flight).toMatchObject({
      flightId: newer.id,
      flightNumber: 'SIA322'
    })
    expect(lanFlightSnapshot(db, older.id)?.flight.flightId).toBe(older.id)
  })

  it('is null with nothing tracked and nothing planned (an active or finished flight is not previewed)', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    createFlight(db, { aircraftId, depIcao: 'WSSS', arrIcao: 'EGLL', status: 'completed' })
    expect(lanFlightSnapshot(db, undefined)).toBeNull()
  })

  it('has a key that changes with the flight shown and with what is saved on it', () => {
    const db = freshDb()
    expect(lanFlightKey(db, undefined)).toBe('none')
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const first = createFlight(db, { aircraftId, depIcao: 'WSSS', arrIcao: 'EGLL' })
    const keyOne = lanFlightKey(db, undefined)
    expect(keyOne).not.toBe('none')
    expect(lanFlightKey(db, undefined)).toBe(keyOne)
    createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'WSSS' })
    expect(lanFlightKey(db, undefined)).not.toBe(keyOne)
    expect(lanFlightKey(db, first.id)).toBe(keyOne)
    expect(lanFlightKey(db, 999)).toBe('none')
  })

  it('sends the recorded airline mark, including a deleted airline, with a bounded PNG', () => {
    const db = freshDb()
    const logo =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aevsAAAAASUVORK5CYII='
    const own = createAirline(db, { name: 'Twin Air', iata: 'T3', colour: '#31568a', logo })
    const plane = createAircraft(db, { registration: 'G-TWIN', icaoType: 'A320', airlineId: own.id })
    const trip = createFlight(db, { aircraftId: plane.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
    deleteAirline(db, own.id, { keepAircraftActive: true })
    expect(lanFlightSnapshot(db, undefined)?.flight.airlineMark).toEqual({
      name: 'Twin Air',
      iata: 'T3',
      colour: '#31568a',
      logo
    })
    for (const bad of [
      'data:image/svg+xml;base64,PHN2Zy8+',
      'data:image/png;base64,AAAA',
      'data:image/png;base64,' + 'A'.repeat(110_000)
    ]) {
      db.run(sql`UPDATE airline SET logo=${bad}, iata='!!', colour='red' WHERE id=${own.id}`)
      expect(lanFlightSnapshot(db, trip.id)?.flight.airlineMark).toEqual({
        name: 'Twin Air',
        iata: null,
        colour: null,
        logo: null
      })
    }
  })
  it('has no registration or type for a free flight with no fleet aircraft', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, { registration: 'G-FREE', icaoType: 'C172' }).id
    const flight = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGKK', status: 'active' })
    db.run(sql`UPDATE flight SET aircraft_id = NULL WHERE id = ${flight.id}`)
    expect(lanFlightSnapshot(db, flight.id)?.flight).toMatchObject({
      registration: null,
      icaoType: null,
      flightNumber: null
    })
  })

  it('gives the active flight, its airports and OFP, and its recorded track', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const flight = createFlight(db, {
      aircraftId,
      depIcao: 'WSSS',
      arrIcao: 'EGLL',
      flightNumber: 'SIA321',
      ofpJson: '{"general":{}}',
      status: 'active'
    })
    const snapshot = lanFlightSnapshot(db, flight.id)
    expect(snapshot?.flight).toEqual({
      flightId: flight.id,
      uuid: expect.stringMatching(/^[0-9a-f-]{36}$/),
      tracking: true,
      depIcao: 'WSSS',
      arrIcao: 'EGLL',
      flightNumber: 'SIA321',
      schedInUtc: null,
      actualOnUtc: null,
      registration: '9V-SKA',
      icaoType: 'A388',
      operatorIata: null,
      ofpJson: '{"general":{}}',
      selection: {
        departureRunway: null,
        sidIdent: null,
        sidTransition: null,
        starIdent: null,
        starTransition: null,
        approachIdent: null,
        approachTransition: null,
        arrivalIcao: null
      }
    })
    expect(snapshot?.trackPoints).toEqual([])
  })

  it('says whether the flight shown is the one being tracked, and gives its uuid, which is how a twin finds its own row', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const planned = createFlight(db, { aircraftId, depIcao: 'WSSS', arrIcao: 'EGLL', status: 'planned' })
    const shown = lanFlightSnapshot(db, undefined)?.flight
    expect(shown).toMatchObject({ flightId: planned.id, tracking: false })
    expect(shown?.uuid).toBe(getFlightUuidById(db, planned.id))
    expect(lanFlightSnapshot(db, planned.id)?.flight.tracking).toBe(true)
  })

  it('carries the flights stored touchdown time, and its key changes when one is recorded', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const flight = createFlight(db, { aircraftId, depIcao: 'WSSS', arrIcao: 'EGLL', status: 'active' })
    expect(lanFlightSnapshot(db, flight.id)?.flight.actualOnUtc).toBeNull()
    const before = lanFlightKey(db, flight.id)
    const landed = recordOn(db, flight.id)
    expect(landed?.actualOnUtc).not.toBeNull()
    expect(lanFlightSnapshot(db, flight.id)?.flight.actualOnUtc).toBe(landed?.actualOnUtc)
    expect(lanFlightKey(db, flight.id)).not.toBe(before)
  })

  it('gives the airline of the fleet aircraft, for the logo beside the flight number', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, {
      registration: '9V-SKA',
      icaoType: 'A388',
      operator: 'Singapore Airlines',
      operatorIata: 'SQ'
    }).id
    const flight = createFlight(db, { aircraftId, depIcao: 'WSSS', arrIcao: 'EGLL', flightNumber: 'SIA321' })
    expect(lanFlightSnapshot(db, flight.id)?.flight.operatorIata).toBe('SQ')
  })

  it('gives the flight’s saved procedures, or the ones the PC’s window chose when it has chosen', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const flight = createFlight(db, {
      aircraftId,
      depIcao: 'WSSS',
      arrIcao: 'EGLL',
      status: 'active',
      selectedDepartureRunway: '02L',
      selectedSidIdent: 'KAMI2A',
      selectedStarIdent: 'SIER7B',
      selectedApproachIdent: 'ILS 27L',
      selectedArrivalIcao: null
    })
    expect(lanFlightSnapshot(db, flight.id)?.flight.selection).toMatchObject({
      departureRunway: '02L',
      sidIdent: 'KAMI2A',
      starIdent: 'SIER7B',
      approachIdent: 'ILS 27L'
    })
    const chosen = {
      departureRunway: '02C',
      sidIdent: null,
      sidTransition: null,
      starIdent: 'TEBU1B',
      starTransition: null,
      approachIdent: null,
      approachTransition: null,
      arrivalIcao: null
    }
    expect(lanFlightSnapshot(db, flight.id, chosen)?.flight.selection).toEqual(chosen)
  })
})

describe('flightForDevice', () => {
  const ofpJson = JSON.stringify({ general: { route: 'DCT' }, notams: ['one'] })
  const snapshot = { flight: { flightId: 4, ofpJson }, trackPoints: [{ id: 1 }] }

  it('sends another WingLog the flight and its track without the OFP', () => {
    expect(flightForDevice(snapshot, 'twin')).toEqual({
      flight: { flightId: 4, ofpJson: null },
      trackPoints: [{ id: 1 }]
    })
  })

  it('sends a phone only the sections of the OFP its pages read', () => {
    expect(flightForDevice(snapshot, 'screen')).toEqual({
      flight: { flightId: 4, ofpJson: JSON.stringify({ general: { route: 'DCT' } }) },
      trackPoints: [{ id: 1 }]
    })
  })

  it('leaves the snapshot it was given as it was', () => {
    flightForDevice(snapshot, 'twin')

    expect(snapshot.flight.ofpJson).toBe(ofpJson)
  })

  it('passes on no flight, and a flight with no OFP, as they are', () => {
    const free = { flight: { flightId: 5, ofpJson: null }, trackPoints: [] }

    expect(flightForDevice(null, 'screen')).toBeNull()
    expect(flightForDevice(free, 'screen')).toBe(free)
  })
})
