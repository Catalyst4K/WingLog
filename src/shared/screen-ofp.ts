/**
 * The part of a flight's OFP that a phone or tablet's pages read, cut down before it is sent to one:
 * a long-haul OFP is about 3 MB, most of it NOTAMs and the text plan, which no page there shows.
 */

/**
 * The sections read: by `parseOfp` for the Dispatch page's figures, and for the planned route and the transition altitudes on Track.
 * A page that starts to read another section adds it here.
 */
const SCREEN_OFP_SECTIONS = [
  'fetch',
  'params',
  'general',
  'api_params',
  'origin',
  'destination',
  'alternate',
  'aircraft',
  'weights',
  'fuel',
  'times',
  'navlog'
]

/**
 * @param ofpJson A flight's stored OFP.
 * @returns It with only the sections a phone's pages read, or null when it cannot be read.
 */
export function screenOfp(ofpJson: string): string | null {
  try {
    const ofp: unknown = JSON.parse(ofpJson)
    if (typeof ofp !== 'object' || ofp === null) return null
    const sections = ofp as Record<string, unknown>
    const read = SCREEN_OFP_SECTIONS.filter((name) => Object.hasOwn(sections, name))
    return JSON.stringify(Object.fromEntries(read.map((name) => [name, sections[name]])))
  } catch {
    return null
  }
}
