import { describe, expect, it } from 'vitest'
import { LIST_NARROW_MAX_RADIUS_PX, listNarrowLayout, listSideSpace, listWideLayout } from './list-layout'

describe('listWideLayout', () => {
  it('puts a large globe to the right at 1280 by 822, as board 03 draws it', () => {
    const { cx, cy, r } = listWideLayout(1280, 822)
    expect(r).toBeCloseTo(452, 0)
    expect(cx).toBeCloseTo(1280 - 452 * 0.74, 0)
    expect(cy).toBeCloseTo(386, 0)
    // Its left edge runs under the 724 px column, its right edge a little past the page.
    expect(cx - r).toBeLessThan(740)
    expect(cx + r).toBeGreaterThan(1280)
  })

  it('keeps the globe within the width in a short, narrow-ish window', () => {
    const { r } = listWideLayout(900, 1200)
    expect(r).toBeCloseTo(900 * 0.36, 5)
  })

  it('keeps the globe beside the list past 1600 px, moved over by the space at the side', () => {
    const at1600 = listWideLayout(1600, 1000)
    const at2200 = listWideLayout(2200, 1000)
    expect(listSideSpace(1600)).toBe(0)
    expect(listSideSpace(2200)).toBe(300)
    expect(at2200.r).toBe(at1600.r)
    expect(at2200.cx).toBeCloseTo(at1600.cx + 300, 5)
  })

  it('gives no negative radius for an empty box', () => {
    expect(listWideLayout(0, 0).r).toBe(0)
  })
})

describe('listNarrowLayout', () => {
  it('centres the globe at the top of its box, no larger than the most', () => {
    expect(listNarrowLayout(760)).toEqual({
      cx: 380,
      cy: 24 + LIST_NARROW_MAX_RADIUS_PX,
      r: LIST_NARROW_MAX_RADIUS_PX
    })
  })

  it('fits a very narrow box with a gap at the sides', () => {
    expect(listNarrowLayout(360).r).toBe(160)
    expect(listNarrowLayout(10).r).toBe(0)
  })
})
