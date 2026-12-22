import { describe, expect, it } from 'vitest'
import type { LandingScoreCategory } from '@shared/ipc'
import {
  keptScoreVersion,
  MAX_SCORE_JSON_CHARS,
  parseKeptScore,
  readLandingScore,
  serialiseKeptScore,
  type KeptLandingScore
} from './kept-landing-score'

const PITCH: LandingScoreCategory = {
  key: 'pitch',
  score: 82,
  ideal: -4,
  tolerance: 6,
  toleranceShort: null,
  toleranceLong: null,
  dangerousPenalty: 0
}

const KEPT: KeptLandingScore = {
  version: 1,
  result: { score: 87, severity: 'firm', categories: [PITCH] },
  wakeCategory: 'M',
  runway: {
    source: 'sim',
    ident: '27L',
    lengthM: 3658,
    widthM: 50,
    displacedThresholdM: 0,
    aimingPointDistanceM: 400
  }
}

describe('a kept landing score', () => {
  it('reads back as it was written, and writes the same text again', () => {
    const json = serialiseKeptScore(KEPT)

    expect(parseKeptScore(json)).toEqual(KEPT)
    expect(serialiseKeptScore(parseKeptScore(json)!)).toBe(json)
    expect(keptScoreVersion(json)).toBe(1)
  })

  it('sends the screens the score and the runway its diagram needs', () => {
    expect(readLandingScore(serialiseKeptScore(KEPT))).toEqual({
      score: KEPT.result,
      runway: { ident: '27L', lengthM: 3658, widthM: 50, displacedThresholdM: 0, aimingPointDistanceM: 400 }
    })
  })

  it('keeps a runway with a figure missing for scoring, and draws none from it', () => {
    const json = serialiseKeptScore({ ...KEPT, runway: { ...KEPT.runway!, widthM: null } })

    expect(parseKeptScore(json)?.runway?.widthM).toBeNull()
    expect(readLandingScore(json).runway).toBeNull()
  })

  // The text also arrives by sync, so it is outside data.
  it.each([
    ['nothing', null],
    ['an empty string', ''],
    ['not JSON', '{"v":1,'],
    ['not an object', '[1,2]'],
    ['no version', '{"score":90}'],
    ['a score that is not a number', '{"v":1,"score":"90"}'],
    ['a text longer than any score', JSON.stringify({ v: 1, score: 90, x: 'x'.repeat(MAX_SCORE_JSON_CHARS) })]
  ])('counts %s as not scored', (_what, json) => {
    expect(parseKeptScore(json)).toBeNull()
    expect(readLandingScore(json)).toEqual({ score: null, runway: null })
  })

  it('leaves out what it does not know, such as a newer version’s category', () => {
    const json = JSON.stringify({
      v: 9,
      score: 70,
      severity: 'bouncy',
      wakeCategory: 'XXL',
      runway: { source: 'guess', ident: '27L', displacedThresholdM: 0 },
      categories: [{ key: 'flare', score: 10 }, null, 'pitch', { key: 'pitch', score: 'high', ideal: -4 }]
    })

    expect(parseKeptScore(json)).toEqual({
      version: 9,
      result: {
        score: 70,
        severity: 'none',
        categories: [{ ...PITCH, score: null, tolerance: null }]
      },
      wakeCategory: null,
      runway: null
    })
  })
})
