import { describe, expect, it } from 'vitest'
import { ClearedApproachEpisodes } from './cleared-approach-episode'

const CLEARED = [
  { title: 'Turn Left', info: '115' },
  { title: 'Cleared Approach', info: 'ILS-Z approach runway 08' }
]
const OTHER = [{ title: 'Tower Frequency', info: '118.150' }]

describe('ClearedApproachEpisodes', () => {
  it('starts an episode when the box first appears, and not again while it stays up', () => {
    const episodes = new ClearedApproachEpisodes()
    expect(episodes.onInfoBoxes(OTHER, 1000)).toBeNull()
    expect(episodes.onInfoBoxes(CLEARED, 2000)).toBe(2000)
    // Boxes are sent again on every change; the box staying up is the same episode.
    expect(episodes.onInfoBoxes(CLEARED, 40_000)).toBeNull()
    expect(episodes.onInfoBoxes(CLEARED, 120_000)).toBeNull()
  })

  it('a box that goes for a moment (under 90 s) and comes back is the same episode', () => {
    const episodes = new ClearedApproachEpisodes()
    expect(episodes.onInfoBoxes(CLEARED, 0)).toBe(0)
    expect(episodes.onInfoBoxes(OTHER, 30_000)).toBeNull()
    expect(episodes.onInfoBoxes(CLEARED, 60_000)).toBeNull()
  })

  it('a box that comes back after more than 90 s is a new episode (flight 445: 12:50:38, then 13:04:57)', () => {
    const episodes = new ClearedApproachEpisodes()
    expect(episodes.onInfoBoxes(CLEARED, 0)).toBe(0)
    expect(episodes.onInfoBoxes(CLEARED, 20_000)).toBeNull()
    expect(episodes.onInfoBoxes(OTHER, 100_000)).toBeNull()
    expect(episodes.onInfoBoxes(CLEARED, 860_000)).toBe(860_000)
  })

  it('a box missing for exactly 90 s is still the same episode', () => {
    const episodes = new ClearedApproachEpisodes()
    expect(episodes.onInfoBoxes(CLEARED, 0)).toBe(0)
    expect(episodes.onInfoBoxes(OTHER, 1000)).toBeNull()
    expect(episodes.onInfoBoxes(CLEARED, 91_000)).toBeNull()
  })

  it('a box that stays up through a long quiet spell, with nothing sent, is the same episode', () => {
    const episodes = new ClearedApproachEpisodes()
    expect(episodes.onInfoBoxes(CLEARED, 0)).toBe(0)
    expect(episodes.onInfoBoxes(CLEARED, 600_000)).toBeNull()
  })
})
