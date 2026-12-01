import { describe, expect, it } from 'vitest'
import {
  hasLocalOnlyGoArounds,
  mergeGoAroundsJson,
  parseGoArounds,
  serializeGoArounds,
  type SavedGoAround
} from './go-arounds'

const A: SavedGoAround = { atUtc: '2026-11-21T12:56:32.000Z', kind: 'approach', icao: 'ZJSY' }
const B: SavedGoAround = { atUtc: '2026-11-21T13:20:00.000Z', kind: 'afterTouchdown', icao: null }

describe('parseGoArounds', () => {
  it('reads what serializeGoArounds wrote, oldest first', () => {
    expect(parseGoArounds(serializeGoArounds([B, A]))).toEqual([A, B])
  })

  it('gives none for nothing, for text that is not JSON, and for JSON that is not a list', () => {
    expect(parseGoArounds(null)).toEqual([])
    expect(parseGoArounds(undefined)).toEqual([])
    expect(parseGoArounds('')).toEqual([])
    expect(parseGoArounds('{not json')).toEqual([])
    expect(parseGoArounds('{"atUtc":"2026-11-21T12:56:32.000Z"}')).toEqual([])
  })

  it('keeps the well-formed entries of a partly bad list, and drops the rest', () => {
    const json = JSON.stringify([
      A,
      null,
      'text',
      { atUtc: 'yesterday', kind: 'approach', icao: null },
      { atUtc: B.atUtc, kind: 'sideways', icao: null },
      { atUtc: B.atUtc, kind: 'approach', icao: 7 },
      { atUtc: 5, kind: 'approach', icao: null },
      { atUtc: B.atUtc, kind: 'afterTouchdown', icao: 'A-VERY-LONG-AIRPORT-NAME' }
    ])
    expect(parseGoArounds(json)).toEqual([A, { atUtc: B.atUtc, kind: 'afterTouchdown', icao: null }])
  })

  it('keeps the newest 50 of a longer list, never the oldest', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      atUtc: new Date(Date.UTC(2026, 10, 21, 12, 0, i)).toISOString(),
      kind: 'approach' as const,
      icao: null
    }))
    const read = parseGoArounds(JSON.stringify(many))
    expect(read).toHaveLength(50)
    expect(read[0].atUtc).toBe(many[30].atUtc)
    expect(read[49].atUtc).toBe(many[79].atUtc)
  })

  it('a flood of entries dated 1970 cannot push a real go-around out', () => {
    const junk = Array.from({ length: 60 }, (_, i) => ({
      atUtc: new Date(i * 1000).toISOString(),
      kind: 'approach',
      icao: null
    }))
    expect(parseGoArounds(JSON.stringify([...junk, A]))).toEqual([A])
  })

  it('accepts only an ISO UTC time, not free text a date parser happens to read, and keeps it in one spelling', () => {
    const json = JSON.stringify([
      { atUtc: 'Jan 1 2026 ' + 'junk'.repeat(10_000), kind: 'approach', icao: null },
      { atUtc: '2026-11-21 12:56:32', kind: 'approach', icao: null },
      { atUtc: '2026-11-21T12:56:32Z', kind: 'approach', icao: 'ZJSY' }
    ])
    expect(parseGoArounds(json)).toEqual([
      { atUtc: '2026-11-21T12:56:32.000Z', kind: 'approach', icao: 'ZJSY' }
    ])
  })
})

describe('serializeGoArounds', () => {
  it('is null for none, and keeps at most 50', () => {
    expect(serializeGoArounds([])).toBeNull()
    const many = Array.from({ length: 60 }, () => A)
    expect(JSON.parse(serializeGoArounds(many) as string)).toHaveLength(50)
  })
})

describe('hasLocalOnlyGoArounds', () => {
  it('is true only when the local list has one the incoming lacks', () => {
    expect(hasLocalOnlyGoArounds(serializeGoArounds([A]), null)).toBe(true)
    expect(hasLocalOnlyGoArounds(serializeGoArounds([A, B]), serializeGoArounds([B]))).toBe(true)
    expect(hasLocalOnlyGoArounds(serializeGoArounds([A]), serializeGoArounds([A, B]))).toBe(false)
    expect(hasLocalOnlyGoArounds(null, serializeGoArounds([A]))).toBe(false)
    expect(hasLocalOnlyGoArounds('junk', 'junk')).toBe(false)
  })

  it('reads the same moment written two ways as one', () => {
    const other = JSON.stringify([{ atUtc: '2026-11-21T12:56:32Z', kind: 'approach', icao: 'ZJSY' }])
    expect(hasLocalOnlyGoArounds(serializeGoArounds([A]), other)).toBe(false)
    expect(parseGoArounds(mergeGoAroundsJson(serializeGoArounds([A]), other))).toEqual([A])
  })
})

describe('mergeGoAroundsJson', () => {
  it('keeps a go-around the incoming row does not have (an older copy of the flight)', () => {
    expect(parseGoArounds(mergeGoAroundsJson(serializeGoArounds([A]), null))).toEqual([A])
    expect(parseGoArounds(mergeGoAroundsJson(serializeGoArounds([A]), serializeGoArounds([])))).toEqual([A])
  })

  it('adds the incoming ones, each go-around once, oldest first', () => {
    const merged = mergeGoAroundsJson(serializeGoArounds([B]), serializeGoArounds([A, B]))
    expect(parseGoArounds(merged)).toEqual([A, B])
  })

  it('is null when neither side has any, and survives a bad value on either side', () => {
    expect(mergeGoAroundsJson(null, undefined)).toBeNull()
    expect(parseGoArounds(mergeGoAroundsJson('garbage', serializeGoArounds([A])))).toEqual([A])
    expect(parseGoArounds(mergeGoAroundsJson(serializeGoArounds([A]), 'garbage'))).toEqual([A])
  })
})
