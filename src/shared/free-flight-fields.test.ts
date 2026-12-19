import { describe, expect, it } from 'vitest'
import { parseFreeFlightFields } from './free-flight-fields'

const GOOD = {
  simRegistration: ' g-eupt ',
  simIcaoType: 'a319',
  depIcao: ' egll ',
  arrIcao: '',
  flightNumber: ' BA1 '
}

describe('parseFreeFlightFields', () => {
  it('tidies what the pilot typed: trimmed, the type and airports upper-cased, a blank airport "ZZZZ"', () => {
    expect(parseFreeFlightFields(GOOD)).toEqual({
      simRegistration: 'g-eupt',
      simIcaoType: 'A319',
      depIcao: 'EGLL',
      arrIcao: 'ZZZZ',
      flightNumber: 'BA1'
    })
  })

  it('takes missing and null fields as none', () => {
    expect(parseFreeFlightFields({})).toEqual({
      simRegistration: null,
      simIcaoType: null,
      depIcao: 'ZZZZ',
      arrIcao: 'ZZZZ',
      flightNumber: null
    })
    expect(parseFreeFlightFields({ simRegistration: '  ', flightNumber: null })).toMatchObject({
      simRegistration: null,
      flightNumber: null
    })
  })

  it('refuses anything that is not an object', () => {
    for (const value of [null, undefined, 'EGLL', 7, true]) expect(parseFreeFlightFields(value)).toBeNull()
  })

  it('refuses a field that is not text, or is too long', () => {
    expect(parseFreeFlightFields({ ...GOOD, flightNumber: 12 })).toBeNull()
    expect(parseFreeFlightFields({ ...GOOD, simRegistration: 'x'.repeat(17) })).toBeNull()
    expect(parseFreeFlightFields({ ...GOOD, simIcaoType: 'A319NEOXX' })).toBeNull()
    expect(parseFreeFlightFields({ ...GOOD, flightNumber: 'BA'.repeat(7) })).toBeNull()
    expect(parseFreeFlightFields({ ...GOOD, depIcao: ['EGLL'] })).toBeNull()
  })

  it('refuses an airport code with anything but letters, digits and a hyphen', () => {
    for (const bad of ['<IMG', 'AB CD', 'EG;LL', 'E', 'EGLLEGLLX', '-EGL', "EG'LL"]) {
      expect(parseFreeFlightFields({ ...GOOD, depIcao: bad })).toBeNull()
      expect(parseFreeFlightFields({ ...GOOD, arrIcao: bad })).toBeNull()
    }
    expect(parseFreeFlightFields({ ...GOOD, depIcao: 'ab-0001' })?.depIcao).toBe('AB-0001')
    expect(parseFreeFlightFields({ ...GOOD, arrIcao: 'K7' })?.arrIcao).toBe('K7')
  })
})
