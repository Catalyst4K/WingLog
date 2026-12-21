import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parseRouteFromOfpJson } from '@shared/ofp-route'
import { parseOfp } from '@shared/simbrief-ofp'
import { FLIGHTS, planFromRecording, readOptions, trimRecording } from './sim-pc-recording'

const read = (fixture: string): string => readFileSync(`src/main/tracking/__fixtures__/${fixture}`, 'utf8')

interface Tick {
  type: string
  tOffsetMs: number
  data: { groundSpeedMs: number }
}

function ticks(recording: string): Tick[] {
  const events = recording.trim().split('\n').slice(1)
  return events.map((line) => JSON.parse(line) as Tick).filter((event) => event.type === 'telemetry')
}

it('starts the short hop a minute before it moves, and keeps the rest of it', () => {
  const whole = read(FLIGHTS.hop.fixture)
  const trimmed = trimRecording(whole)
  expect(trimmed.split('\n')[0]).toBe(whole.split('\n')[0])
  const kept = ticks(trimmed)
  expect(kept[0].tOffsetMs).toBeLessThan(2_000)
  expect(kept.find((tick) => tick.data.groundSpeedMs > 2)?.tOffsetMs).toBe(60_000)
  expect(kept.at(-1)?.data).toEqual(ticks(whole).at(-1)?.data)
})

it('leaves a recording that starts in the air as it is', () => {
  const whole = read(FLIGHTS.arrival.fixture)
  expect(ticks(trimRecording(whole))).toEqual(ticks(whole))
})

it.each(Object.keys(FLIGHTS))('makes a plan the app can read for %s', (name) => {
  const flight = FLIGHTS[name]
  const plan = planFromRecording(trimRecording(read(flight.fixture)), flight, 10)
  const ofp = parseOfp(JSON.parse(plan.ofpJson ?? ''))
  expect(ofp).toMatchObject({ flightNumber: 'RPA72', depIcao: flight.dep, arrIcao: flight.arr })
  expect(parseRouteFromOfpJson(plan.ofpJson ?? null)).toHaveLength(12)
  expect(Date.parse(plan.schedInUtc ?? '')).toBeGreaterThan(Date.parse(plan.schedOutUtc ?? ''))
})

it('plans the short hop for about the distance it flies', () => {
  const flight = FLIGHTS.hop
  const ofp = parseOfp(JSON.parse(planFromRecording(read(flight.fixture), flight, 10).ofpJson ?? ''))
  const nm = ofp.waypoints.reduce((sum, fix) => sum + fix.distanceNm, 0)
  expect(nm).toBeGreaterThan(130)
  expect(nm).toBeLessThan(220)
})

it('reads the choices, and refuses one it does not have', () => {
  expect(readOptions([])).toEqual({ flight: FLIGHTS.hop, speed: 10, free: false })
  expect(readOptions(['--flight', 'arrival', '--speed', '20', '--free'])).toEqual({
    flight: FLIGHTS.arrival,
    speed: 20,
    free: true
  })
  for (const wrong of ['moon', 'constructor']) expect(() => readOptions(['--flight', wrong])).toThrow('hop')
  for (const wrong of ['0', '201', 'fast']) expect(() => readOptions(['--speed', wrong])).toThrow('200')
})
