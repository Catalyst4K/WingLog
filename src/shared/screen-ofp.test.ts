import { describe, expect, it } from 'vitest'
import OFP from './__fixtures__/long-haul-ofp.json'
import { formatEnrouteOnly, parseRouteProcedures, parseTransitionAltitudes, segmentWaypoints } from './route'
import { screenOfp } from './screen-ofp'
import { parseOfp } from './simbrief-ofp'

// A real RKSI to EGLL plan, cut to the fields read and with everything personal replaced; its NOTAMs and text plan are a line each.
const full = JSON.stringify(OFP)
const trimmed = screenOfp(full) as string

/** What `parseOfp` makes of an OFP, without the OFP itself. */
function figures(ofpJson: string) {
  const { rawJson, ...read } = parseOfp(JSON.parse(ofpJson))
  expect(rawJson).not.toBe('')
  return read
}

describe('screenOfp', () => {
  it('reads the same from the cut OFP as from the whole one, for every figure the Dispatch page shows', () => {
    expect(figures(trimmed)).toEqual(figures(full))
    // The fixture has something to lose: metric step climbs over China, a route of 150 fixes, an alternate.
    expect(figures(full).stepClimbs.map((climb) => climb.native.unit)).toContain('m')
    expect(figures(full).waypoints).toHaveLength(150)
    expect(figures(full).altnIcao).not.toBe('')
  })

  it('draws the same route, transition altitudes and procedures', () => {
    expect(formatEnrouteOnly(trimmed)).toBe(formatEnrouteOnly(full))
    expect(segmentWaypoints(trimmed)).toEqual(segmentWaypoints(full))
    expect(parseTransitionAltitudes(trimmed)).toEqual(parseTransitionAltitudes(full))
    expect(parseRouteProcedures(trimmed)).toEqual(parseRouteProcedures(full))
    expect(formatEnrouteOnly(full)).not.toBe('')
    expect(parseTransitionAltitudes(full)).not.toBeNull()
    expect(parseRouteProcedures(full).starIdent).toBe('LOGA2H')
  })

  it('leaves out the NOTAMs, the text plan and every other section no page reads', () => {
    const sent = Object.keys(JSON.parse(trimmed) as object)

    expect(sent).toContain('navlog')
    for (const unread of ['notams', 'text', 'weather', 'files', 'crew']) expect(sent).not.toContain(unread)
  })

  it('gives nothing for text that is not an OFP', () => {
    expect(screenOfp('not json')).toBeNull()
    expect(screenOfp('null')).toBeNull()
    expect(screenOfp('5')).toBeNull()
  })
})
