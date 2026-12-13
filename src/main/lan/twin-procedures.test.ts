import { describe, expect, it, vi } from 'vitest'
import { emptyProcedureSelection } from '@shared/procedure-selection'
import { twinProcedureQueries } from './twin-procedures'

const CHOICE = { ...emptyProcedureSelection(), departureRunway: '07R', sidIdent: 'PECA3A' }

function setup(shown: string | null) {
  const choose = vi.fn()
  const queries = twinProcedureQueries({ shownFlightUuid: () => shown, choose })
  return { choose, ask: queries['track.chooseProcedures'] }
}

describe('a twin’s procedure choice named to a flight (twin-gaps step 8, edges 1 and 2)', () => {
  it('is taken for the flight the sim PC shows, whether it is tracked or the newest planned', () => {
    const { choose, ask } = setup('shown-flight')
    expect(ask(CHOICE, 'shown-flight')).toEqual({ taken: true })
    expect(choose).toHaveBeenCalledWith(CHOICE)
  })

  it('is refused for any other flight, with the reason, and changes nothing (a flight that finished a moment ago)', () => {
    const { choose, ask } = setup('shown-flight')
    expect(ask(CHOICE, 'finished-flight')).toEqual({ taken: false, reason: 'other-flight' })
    expect(choose).not.toHaveBeenCalled()
  })

  it('is refused when the sim PC shows no flight at all', () => {
    const { choose, ask } = setup(null)
    expect(ask(CHOICE, 'finished-flight')).toEqual({ taken: false, reason: 'no-flight' })
    expect(choose).not.toHaveBeenCalled()
  })

  it('is refused as a bad request when the choice or the flight is not what a twin would send', () => {
    const { choose, ask } = setup('shown-flight')
    expect(() => ask({ sidIdent: 7 }, 'shown-flight')).toThrow('Invalid procedure selection')
    for (const odd of [undefined, null, '', 7, 'x'.repeat(65)])
      expect(() => ask(CHOICE, odd)).toThrow('Invalid flight')
    expect(choose).not.toHaveBeenCalled()
  })
})
