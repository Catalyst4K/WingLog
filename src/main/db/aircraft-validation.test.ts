import { describe, expect, it } from 'vitest'
import { parseAircraftChanges, parseAircraftInput } from './aircraft-validation'

describe('parseAircraftInput', () => {
  it('accepts the minimum required fields', () => {
    const result = parseAircraftInput({ registration: ' G-ABCD ', icaoType: 'A320' })
    expect(result).toEqual({ data: { registration: 'G-ABCD', icaoType: 'A320' } })
  })

  it('rejects a non-object', () => {
    expect(parseAircraftInput(null)).toEqual({ error: 'Expected an object' })
    expect(parseAircraftInput('G-ABCD')).toEqual({ error: 'Expected an object' })
  })

  it.each(['registration', 'icaoType'])('rejects a missing required field "%s"', (field) => {
    const input: Record<string, string> = { registration: 'G-ABCD', icaoType: 'A320' }
    delete input[field]
    expect(parseAircraftInput(input)).toEqual({ error: `"${field}" is required` })
  })

  it('rejects a blank required field', () => {
    expect(parseAircraftInput({ registration: '  ', icaoType: 'A320' })).toEqual({
      error: '"registration" is required'
    })
  })

  it('carries through valid optional fields', () => {
    const result = parseAircraftInput({
      registration: 'G-ABCD',
      icaoType: 'A320',
      operator: 'Test Air',
      simbriefAirframeId: '123456_1582090020',
      currentIcao: 'EGLL'
    })
    expect(result).toEqual({
      data: {
        registration: 'G-ABCD',
        icaoType: 'A320',
        operator: 'Test Air',
        simbriefAirframeId: '123456_1582090020',
        currentIcao: 'EGLL'
      }
    })
  })

  it('rejects a non-string optional field', () => {
    const result = parseAircraftInput({ registration: 'G-ABCD', icaoType: 'A320', operator: 42 })
    expect(result).toEqual({ error: '"operator" must be a string' })
  })

  // Real bug, found live (docs/plans/simbrief-airframe-picker.md): a field the caller
  // explicitly blanks must come back as `null`, not be dropped from `data` entirely — an
  // update's `.set()` only touches columns actually present in its payload, so a dropped
  // field silently leaves the row's existing value untouched instead of clearing it.
  it('clears an explicitly blank optional field to null, rather than omitting it', () => {
    const result = parseAircraftInput({
      registration: 'G-ABCD',
      icaoType: 'A320',
      simbriefAirframeId: '',
      operatorIata: null
    })
    expect(result).toEqual({
      data: {
        registration: 'G-ABCD',
        icaoType: 'A320',
        simbriefAirframeId: null,
        operatorIata: null
      }
    })
  })

  describe('the photo fields', () => {
    const base = { registration: 'G-ABCD', icaoType: 'A320' }
    const OWN = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='

    it('carries a looked-up photo link, its full-size link and the pilot’s own picture', () => {
      const result = parseAircraftInput({
        ...base,
        photoThumbnailUrl: 'https://airport-data.com/images/aircraft/thumbnails/001/685/001685661.jpg',
        photoUrl: 'https://image.airport-data.com/aircraft/001685661.jpg',
        customPhoto: OWN
      })
      expect(result).toEqual({
        data: {
          ...base,
          photoThumbnailUrl: 'https://airport-data.com/images/aircraft/thumbnails/001/685/001685661.jpg',
          photoUrl: 'https://image.airport-data.com/aircraft/001685661.jpg',
          customPhoto: OWN
        }
      })
    })

    it('carries a Planespotters photo with its photographer and page', () => {
      const photo = {
        planespottersPhotoUrl: 'https://t.plnspttrs.net/00978/1947470_54b1bd86b7_280.jpg',
        planespottersPhotographer: 'John Robert Murdoch',
        planespottersPageUrl: 'https://www.planespotters.net/photo/1947470/g-eztk'
      }
      expect(parseAircraftInput({ ...base, ...photo })).toEqual({ data: { ...base, ...photo } })
    })

    it('clears the pilot’s own picture when it is sent as null', () => {
      expect(parseAircraftInput({ ...base, customPhoto: null })).toEqual({
        data: { ...base, customPhoto: null }
      })
    })

    it.each([
      ['a link that is not https', 'photoUrl', 'http://image.airport-data.com/aircraft/1.jpg'],
      ['a script link', 'photoThumbnailUrl', 'javascript:alert(1)'],
      ['text that is not a link', 'photoUrl', 'not a url'],
      ['a file link', 'photoUrl', 'file:///C:/Users/pilot/secret.jpg'],
      ['a picture that is not a JPEG', 'customPhoto', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='],
      ['a data URL that is not base64', 'customPhoto', 'data:image/jpeg;base64,not base64!'],
      ['a plain link in place of a picture', 'customPhoto', 'https://example.com/me.jpg'],
      ['a picture over the size limit', 'customPhoto', 'data:image/jpeg;base64,' + 'A'.repeat(1_500_000)],
      ['a Planespotters photo on another host', 'planespottersPhotoUrl', 'https://evil.example/a.jpg'],
      ['a Planespotters page on another host', 'planespottersPageUrl', 'https://evil.example/photo/1'],
      [
        'a Planespotters page that is not https',
        'planespottersPageUrl',
        'http://www.planespotters.net/photo/1'
      ],
      ['a photographer with a control character', 'planespottersPhotographer', 'Eve\u0007']
    ])('rejects %s', (_label, field, value) => {
      expect(parseAircraftInput({ ...base, [field]: value })).toEqual({
        error: `"${field}" is not a picture or link WingLog can keep`
      })
    })
  })

  it('still omits a field genuinely absent from the input, distinct from an explicit blank', () => {
    const result = parseAircraftInput({ registration: 'G-ABCD', icaoType: 'A320' })
    expect(result).toEqual({ data: { registration: 'G-ABCD', icaoType: 'A320' } })
    if ('data' in result) {
      expect('simbriefAirframeId' in result.data).toBe(false)
    }
  })
})

describe('parseAircraftChanges', () => {
  it('takes only the fields present, a blank one as a clearing', () => {
    expect(parseAircraftChanges({ operator: ' Test Air ', currentIcao: '' })).toEqual({
      data: { operator: 'Test Air', currentIcao: null }
    })
  })

  it.each([{ registration: ' ' }, { icaoType: null }, { operator: 5 }, 'G-TEST'])('refuses %j', (raw) => {
    expect(parseAircraftChanges(raw)).toHaveProperty('error')
  })
})

describe('the Fleet field (airlineId)', () => {
  const base = { registration: 'G-ABCD', icaoType: 'A320' }

  it('leaves it out when the input has none, so an edit keeps the airline', () => {
    expect(parseAircraftChanges({ operator: 'Test Air' })).toEqual({ data: { operator: 'Test Air' } })
  })

  it('takes null as the personal fleet and a whole number as an airline', () => {
    expect(parseAircraftInput({ ...base, airlineId: null })).toEqual({ data: { ...base, airlineId: null } })
    expect(parseAircraftInput({ ...base, airlineId: 3 })).toEqual({ data: { ...base, airlineId: 3 } })
    expect(parseAircraftChanges({ airlineId: 3 })).toEqual({ data: { airlineId: 3 } })
  })

  it.each([
    ['text', '3'],
    ['a fraction', 1.5],
    ['zero', 0],
    ['a negative number', -2],
    ['not a number', Number.NaN],
    ['infinity', Number.POSITIVE_INFINITY],
    ['a number too big to be exact', 2 ** 60],
    ['an object', { id: 3 }],
    ['a list', [3]],
    ['true', true]
  ])('refuses %s, naming nothing it was given', (_name, airlineId) => {
    expect(parseAircraftInput({ ...base, airlineId })).toEqual({
      error: 'missing or malformed required field'
    })
    expect(parseAircraftChanges({ airlineId })).toEqual({ error: 'missing or malformed required field' })
  })
})
