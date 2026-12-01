import { describe, expect, it } from 'vitest'
import { mergeGoAroundsJson, parseGoArounds, serializeGoArounds, type SavedGoAround } from './go-arounds'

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

  it('reads at most 50 entries', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      atUtc: new Date(Date.UTC(2026, 10, 21, 12, 0, i)).toISOString(),
      kind: 'approach' as const,
      icao: null
    }))
    expect(parseGoArounds(JSON.stringify(many))).toHaveLength(50)
  })
})

describe('serializeGoArounds', () => {
  it('is null for none, and keeps at most 50', () => {
    expect(serializeGoArounds([])).toBeNull()
    const many = Array.from({ length: 60 }, () => A)
    expect(JSON.parse(serializeGoArounds(many) as string)).toHaveLength(50)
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
