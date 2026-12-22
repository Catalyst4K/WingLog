import { describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createDb } from '../db/client'
import { createAirline, deleteAirline } from '../db/airline-repo'
import { createAircraft } from '../db/aircraft-repo'
import { createFlight, getFlightUuidById, recordOn } from '../db/flight-repo'
import { createTrackPoint, listTrackPoints } from '../db/track-point-repo'
import { FlightMirror } from '../host-link/flight-mirror'
import { simplifyTrackPoints } from '../tracking/track-simplify'
import { flightForDevice, lanFlightKey, lanFlightSnapshot } from './lan-flight'

function freshDb() {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  return db
}

/**
 * A long flight as it records, one point a second: a taxi out with a corner, a climb, a cruise with a turn and a step climb, a
 * descent, a landing and a taxi in, with the small noise real altitude and speed readings carry.
 */
function recordLongFlight(db: ReturnType<typeof freshDb>, flightId: number, count: number): void {
  const start = Date.parse('2026-12-01T08:00:00Z')
  db.transaction((tx) => {
    for (let i = 0; i < count; i++) {
      const onGround = i < 300 || i >= count - 300
      const climbed = Math.min(1, Math.max(0, (i - 300) / 900), Math.max(0, (count - 300 - i) / 900))
      const altitudeM = onGround ? 25 : 25 + climbed * (i > count / 2 ? 11_900 : 11_300) + (i % 7)
      const speedMs = onGround ? 8 : 90 + climbed * 140 + (i % 5) * 0.2
      createTrackPoint(tx, {
        flightId,
        tsUtc: new Date(start + i * 1000).toISOString(),
        latitude: 51 - i * 0.002 + (i < 150 ? i * 0.00001 : 0),
        longitude: -0.4 + i * 0.001 + (i > count / 3 ? (i - count / 3) * 0.002 : 0),
        altitudeM,
        altitudeAglM: onGround ? 0 : altitudeM,
        indicatedAirspeedMs: speedMs,
        groundSpeedMs: speedMs,
        verticalSpeedMs: 0,
        headingTrueDeg: 90,
        pitchDeg: 2,
        bankDeg: 0,
        phase: onGround ? 'taxi' : 'cruise',
        onGround,
        fuelKg: 50_000 - i,
        pressureAltitudeM: altitudeM,
        machSpeed: 0.8,
        gForce: 1,
        windSpeedMs: 12,
        windDirectionDeg: 270,
        resumeSegment: 0,
        simRate: 1,
        excludedReason: null
      })
    }
  })
}

describe('lanFlightSnapshot', () => {
  it('keeps a 5,000-point flight under 1 MiB, and a twin draws the same track from it as the sim PC does', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const flight = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'WSSS', status: 'active' })
    recordLongFlight(db, flight.id, 5000)
    const all = listTrackPoints(db, flight.id)

    const snapshot = lanFlightSnapshot(db, flight.id)
    const sent = JSON.stringify(snapshot)

    expect(JSON.stringify(all).length).toBeGreaterThan(1024 * 1024)
    expect(Buffer.byteLength(sent)).toBeLessThan(1024 * 1024)
    const mirror = new FlightMirror(() => 7)
    const received = JSON.parse(sent) as NonNullable<typeof snapshot>
    mirror.setFlight(received, () => received.trackPoints)
    const onTwin = simplifyTrackPoints(mirror.livePoints(7) ?? [])
    expect(onTwin.map((p) => p.id)).toEqual(simplifyTrackPoints(all).map((p) => p.id))
  })

  it('leaves the points a cleanup excluded out of what a device is sent', () => {
    const db = freshDb()
    const aircraftId = createAircraft(db, { registration: '9V-SKA', icaoType: 'A388' }).id
    const flight = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'WSSS', status: 'active' })
    recordLongFlight(db, flight.id, 700)
    db.run(sql`UPDATE track_point SET excluded_reason = 'teleport' WHERE id = 1`)

    expect(lanFlightSnapshot(db, flight.id)?.trackPoints.map((p) => p.id)).not.toContain(1)
  })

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
