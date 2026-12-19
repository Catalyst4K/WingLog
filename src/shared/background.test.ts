import { describe, expect, it } from 'vitest'
import { asBackground, DEFAULT_BACKGROUND } from './background'

describe('asBackground', () => {
  it('accepts the two choices', () => {
    expect(asBackground('timeOfDay')).toBe('timeOfDay')
    expect(asBackground('plain')).toBe('plain')
  })

  it('refuses anything else, so a bad stored value or argument never gets through', () => {
    for (const value of ['', 'Plain', 'time-of-day', 'dark', null, undefined, 0, {}, ['plain']]) {
      expect(asBackground(value), String(value)).toBeNull()
    }
  })

  it('defaults to the time of day', () => {
    expect(DEFAULT_BACKGROUND).toBe('timeOfDay')
  })
})
