import { describe, expect, it } from 'vitest'
import { labelsOverlap, placeStepLabels } from './step-labels'

const LABEL = 'DAGGA ↑ 37,000 ft'

describe('placeStepLabels', () => {
  it('centres each label over its arrow', () => {
    const [place] = placeStepLabels([{ text: LABEL, at: 0.5 }], 600)
    expect(place).toEqual({ leftPx: 300 - 113 / 2, widthPx: 113, inline: true })
  })

  it('moves a label in from either end of the row rather than cutting it off', () => {
    const places = placeStepLabels(
      [
        { text: LABEL, at: 0 },
        { text: LABEL, at: 1 }
      ],
      600
    )
    expect(places.map((p) => [p.leftPx, p.inline])).toEqual([
      [0, true],
      [487, true]
    ])
  })

  it('leaves out of the row a label that would be drawn over the one before, and fits the next clear one', () => {
    const places = placeStepLabels(
      [
        { text: LABEL, at: 0.3 },
        { text: LABEL, at: 0.35 },
        { text: LABEL, at: 0.7 }
      ],
      600
    )
    expect(places.map((p) => p.inline)).toEqual([true, false, true])
    expect(labelsOverlap(places[0]!, places[1]!)).toBe(true)
    expect(labelsOverlap(places[0]!, places[2]!)).toBe(false)
  })

  it('leaves out a label wider than the row', () => {
    expect(placeStepLabels([{ text: LABEL, at: 0.5 }], 80)[0]?.inline).toBe(false)
  })
})
