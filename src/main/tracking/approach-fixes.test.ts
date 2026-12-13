import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { NavdataLeg } from '@shared/ipc'
import { approachFixesFromLegs } from './approach-fixes'

const leg = (fixIdent: string | null, fixLatitude: number, fixLongitude: number): NavdataLeg => ({
  type: 15,
  fixIdent,
  fixType: 'W',
  fixLatitude,
  fixLongitude,
  turnDirection: 0,
  courseDeg: 0,
  altitude1: 0,
  altitude2: 0,
  speedLimit: 0,
  routeDistanceM: 0
})

describe('approachFixesFromLegs', () => {
  it("gives EGLL's ILS 09L via LAM (a committed copy of its cached legs) as the fixes LAM, LAM30, LA34A, GWC40, CF09L, FF09L, RW09L", () => {
    const legs = JSON.parse(
      readFileSync(new URL('./__fixtures__/egll-ils-09l-lam-legs.json', import.meta.url), 'utf8')
    ) as NavdataLeg[]
    const fixes = approachFixesFromLegs(legs)
    expect(fixes.map((f) => f.ident)).toEqual(['LAM', 'LAM30', 'LA34A', 'GWC40', 'CF09L', 'FF09L', 'RW09L'])
    expect(fixes[0]).toEqual({ ident: 'LAM', lat: 51.646025106310844, lon: 0.1517026126384735 })
  })

  it('leaves out a leg with no fix of its own and one at a loading position, and a fix repeated one after another', () => {
    const fixes = approachFixesFromLegs([
      leg(null, 51, 0),
      leg('AAA', 51, 0),
      leg('AAA', 51, 0),
      leg('BBB', 0, 0),
      leg('CCC', 51.5, 0.5)
    ])
    expect(fixes.map((f) => f.ident)).toEqual(['AAA', 'CCC'])
  })

  it('is empty when the legs are unknown', () => {
    expect(approachFixesFromLegs([])).toEqual([])
  })
})
