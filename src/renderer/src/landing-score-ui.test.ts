import { describe, expect, it } from 'vitest'
import {
  BAD_CATEGORY_THRESHOLD,
  categoryScoreOutOf10,
  describeCategoryTolerance,
  formatCategoryScore,
  isCategoryBad
} from './landing-score-ui'
import i18n from './i18n'

describe('isCategoryBad', () => {
  it('is false for a perfect score', () => {
    expect(isCategoryBad(100)).toBe(false)
  })

  it('is false exactly at the threshold', () => {
    expect(isCategoryBad(BAD_CATEGORY_THRESHOLD)).toBe(false)
  })

  it('is true just under the threshold', () => {
    expect(isCategoryBad(BAD_CATEGORY_THRESHOLD - 1)).toBe(true)
  })

  it('is false for a null (unavailable) category, not a fabricated verdict', () => {
    expect(isCategoryBad(null)).toBe(false)
  })
})

describe('categoryScoreOutOf10', () => {
  it('rescales a 0-100 score onto a plain 0-10 rating', () => {
    expect(categoryScoreOutOf10(100)).toBe(10)
    expect(categoryScoreOutOf10(0)).toBe(0)
    expect(categoryScoreOutOf10(89)).toBe(9) // rounds, doesn't floor
    expect(categoryScoreOutOf10(84)).toBe(8)
  })
})

describe('formatCategoryScore', () => {
  it('formats a category score as a plain integer out of 10', () => {
    expect(formatCategoryScore(i18n.t, 100)).toBe('10')
    expect(formatCategoryScore(i18n.t, 89)).toBe('9')
    expect(formatCategoryScore(i18n.t, 0)).toBe('0')
  })

  it('formats a missing category as "N/A"', () => {
    expect(formatCategoryScore(i18n.t, null)).toBe('N/A')
  })
})

describe('describeCategoryTolerance', () => {
  it('describes vertical speed against its real sweet spot, not penalizing a soft landing hard', () => {
    // M: sweet 120, tolerance 360 -> firm-side zero at 480. Soft-side zero (120-360=-240) is
    // never reachable (fpm can't go negative), so the copy doesn't mention it at all.
    expect(describeCategoryTolerance(i18n.t, 'verticalSpeed', 120, 360, 'ft')).toBe(
      "Sweet spot: 120 fpm for this aircraft's wake category. A softer touchdown is barely penalized — score only reaches 0 if too firm, at 480 fpm."
    )
  })

  it('describes g-force symmetrically around its ideal', () => {
    expect(describeCategoryTolerance(i18n.t, 'gForce', 1, 1, 'ft')).toBe(
      'Ideal: 1.0 g. Score reaches 0 at 0.0 g or 2.0 g.'
    )
  })

  it(
    'flips pitch to a conventional positive nose-up reading — the internal `ideal` is ' +
      'SimVar-signed (negative = nose-up), but a pilot reads a flare as a positive number ' +
      '(Callum, 2026-09-13: "I think you forgot to flip the value")',
    () => {
      expect(describeCategoryTolerance(i18n.t, 'pitch', -4, 8, 'ft')).toBe(
        'Ideal: 4° nose-up. Score reaches 0 at -4° or 12°.'
      )
    }
  )

  it('describes bank and crab as symmetric ± bands around 0', () => {
    expect(describeCategoryTolerance(i18n.t, 'bank', 0, 8, 'ft')).toBe(
      'Ideal: 0° (wings level). Score reaches 0 at ±8°.'
    )
    expect(describeCategoryTolerance(i18n.t, 'crab', 0, 9, 'ft')).toBe('Ideal: 0°. Score reaches 0 at ±9°.')
  })

  it(
    'describes distance-from-aiming-point with two different reaches-0 distances, since it has ' +
      'two distinct real physical hard limits (2026-09-26) rather than one shared tolerance',
    () => {
      expect(describeCategoryTolerance(i18n.t, 'distanceFromAimingPoint', 0, 500, 'm', 400, 500)).toBe(
        'Ideal: touchdown on the aiming point. Score reaches 0 at the threshold (400\u00a0m short of ' +
          "the aiming point) or at 500\u00a0m past it — this runway's own real touchdown-zone marking extent."
      )
    }
  )

  it('describes centreline offset in the chosen distance unit', () => {
    expect(describeCategoryTolerance(i18n.t, 'centrelineOffset', 0, 12.5, 'ft')).toBe(
      "Ideal: on the centreline. Score reaches 0 at 41\u00a0ft off it — half this runway's real width."
    )
  })

  it('reports unavailable rather than fabricating a value when there is no runway match', () => {
    expect(describeCategoryTolerance(i18n.t, 'crab', null, null, 'ft')).toBe(
      'Not available for this landing — no matched runway.'
    )
  })

  it('is written in the app’s language, with that language’s decimals', async () => {
    await i18n.changeLanguage('de')
    const text = describeCategoryTolerance(i18n.t, 'gForce', 1, 0.5, 'ft')
    await i18n.changeLanguage('en')
    // German words arrive with the translations; the decimal comma is this function's own part.
    expect(text).toContain('1,0 g')
    expect(text).toContain('0,5 g')
  })
})
