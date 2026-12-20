/**
 * The geometry of Ground services' stand picture (docs gsx-stand-view.md, step 1, board 10): from your stand and the airport's other
 * stands, the row of stands beside yours, the terminal band 8 m beyond that row's noses, whether yours is a remote stand (no row, so no
 * terminal and no jetway), and each stand in the picture's own frame: your aircraft at the middle, nose up, metres. There is no drawing
 * here; `StandPicture.tsx` (step 2) draws from this.
 *
 * What is known and what is assumed: the sim gives a stand's position and heading, and often twin entries for one stand (a MARS stand's
 * two halves, with a suffix, 8 m ahead and 20 to 40 m to either side, checked in the captured VHHH and EGLL stands). It gives no
 * terminal shape and no flag for a gate against a remote stand in what `NavdataStand` keeps, so "remote" here means "no row of stands
 * beside it facing the same way". A remote apron whose stands stand in a row looks like a gate row to this; step 3's sim check
 * (`gsx-stand-view.md`) is where that is seen.
 */

import { offsetFrom } from './geo'
import type { NavdataStand } from './ipc'

/** How far ahead of its stand point an aircraft's nose is: the picture's aircraft is drawn centred on the stand, nose up. */
export const NOSE_AHEAD_M = 20

/** The terminal band's near edge lies this far beyond the row's furthest nose (round 3, "terminal A"). */
export const TERMINAL_GAP_M = 8

/** A stand is in your stand's row when it faces the way yours does, to within this many degrees. */
const SAME_SIDE_HEADING_TOLERANCE_DEG = 20

/** ... and its nose is on the same line, to within this many metres along the heading (a twin half is 8 m ahead). */
const SAME_LINE_TOLERANCE_M = 15

/** Walking outwards from your stand, a gap wider than this ends the row (the captured VHHH gates are up to 170 m apart). */
export const MAX_ROW_GAP_M = 200

/** A stand in the picture's frame: metres right of your aircraft's centre line and ahead of its centre, as the pilot sees it. */
export interface PictureStand {
  name: string
  rightM: number
  aheadM: number
}

/** What the picture shows. */
export interface StandPicture {
  /** Your stand, at the middle of the frame. */
  mine: PictureStand
  /** The picture is turned so this heading points up. */
  headingDeg: number
  /** The other stands of the row, left to right, with twin entries of one stand counted once. Empty for a remote stand. */
  row: PictureStand[]
  /** True when no row of stands faces the way yours does: no terminal, no jetway, the stand's number painted on the ground. */
  remote: boolean
  /** How far ahead of your aircraft's centre the terminal band's edge lies; null for a remote stand. */
  terminalAheadM: number | null
}

/**
 * Where a stand is in your stand's frame.
 *
 * @param mine Your stand.
 * @param other The other stand.
 * @returns The other stand in the frame, with how far its heading is from yours.
 */
function inFrame(mine: NavdataStand, other: NavdataStand): PictureStand & { headingOffDeg: number } {
  const { eastM, northM } = offsetFrom(mine, other)
  const heading = (mine.headingDeg * Math.PI) / 180
  const headingOffDeg = Math.abs(((((other.headingDeg - mine.headingDeg) % 360) + 540) % 360) - 180)
  return {
    name: other.name,
    rightM: eastM * Math.cos(heading) - northM * Math.sin(heading),
    aheadM: eastM * Math.sin(heading) + northM * Math.cos(heading),
    headingOffDeg
  }
}

/**
 * Keeps one entry for each stand name: the plain one (suffix 0) where there is one, as ATC's name means it, else the first.
 *
 * @param stands Stands, possibly with twin entries.
 * @returns One stand for each name.
 */
function oneEntryEach(stands: readonly NavdataStand[]): NavdataStand[] {
  const byName = new Map<string, NavdataStand>()
  for (const stand of stands) {
    const key = stand.name.toUpperCase()
    const kept = byName.get(key)
    if (!kept || (kept.suffix !== 0 && stand.suffix === 0)) byName.set(key, stand)
  }
  return [...byName.values()]
}

/**
 * The stands on one side of yours, nearest first, kept while each is within `MAX_ROW_GAP_M` of the one before.
 *
 * @param candidates Stands facing your way on your line, with their right offsets.
 * @param side 1 for the right of your aircraft, -1 for the left.
 * @returns The ones that form the row on that side, nearest first.
 */
function chain(candidates: readonly PictureStand[], side: 1 | -1): PictureStand[] {
  const onSide = candidates.filter((c) => c.rightM * side > 0).sort((a, b) => (a.rightM - b.rightM) * side)
  const kept: PictureStand[] = []
  let last = 0
  for (const stand of onSide) {
    if (Math.abs(stand.rightM - last) > MAX_ROW_GAP_M) break
    kept.push(stand)
    last = stand.rightM
  }
  return kept
}

/**
 * Works out the picture for a stand.
 *
 * @param mine Your stand, the one `nearestStand` gave (a twin entry is fine: it is the frame).
 * @param stands Every stand the airport has, yours included.
 * @returns The picture's geometry.
 */
export function buildStandPicture(mine: NavdataStand, stands: readonly NavdataStand[]): StandPicture {
  const others = oneEntryEach(stands.filter((s) => s.name.toUpperCase() !== mine.name.toUpperCase()))
  const candidates = others
    .map((s) => inFrame(mine, s))
    .filter(
      (s) => s.headingOffDeg <= SAME_SIDE_HEADING_TOLERANCE_DEG && Math.abs(s.aheadM) <= SAME_LINE_TOLERANCE_M
    )
  const row = [...chain(candidates, -1).reverse(), ...chain(candidates, 1)].map(
    ({ name, rightM, aheadM }) => ({
      name,
      rightM,
      aheadM
    })
  )
  const picture: StandPicture = {
    mine: { name: mine.name, rightM: 0, aheadM: 0 },
    headingDeg: mine.headingDeg,
    row,
    remote: row.length === 0,
    terminalAheadM: null
  }
  if (row.length > 0) {
    const furthest = Math.max(0, ...row.map((s) => s.aheadM))
    picture.terminalAheadM = furthest + NOSE_AHEAD_M + TERMINAL_GAP_M
  }
  return picture
}
