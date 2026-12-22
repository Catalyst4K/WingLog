import { CUSTOM_PHOTO_MAX_CHARS, CUSTOM_PHOTO_PREFIX } from '@shared/aircraft-photo'
import { describe, expect, it } from 'vitest'
import { aircraft, flight, flightInvoice, landing } from '../db/schema'
import { validateSyncFields } from './sync-row-validation'

describe('validateSyncFields', () => {
  it('keeps the table fields of a good aircraft row, including nulls on nullable columns', () => {
    const result = validateSyncFields(aircraft, {
      registration: 'G-ABCD',
      icaoType: 'A320',
      operator: null,
      currentIcao: 'EGLL'
    })
    expect(result).toEqual({
      ok: true,
      fields: { registration: 'G-ABCD', icaoType: 'A320', operator: null, currentIcao: 'EGLL' }
    })
  })

  it('drops keys the table does not have and the ones the engine sets itself', () => {
    const result = validateSyncFields(
      flight,
      {
        id: 1,
        uuid: 'someone-elses',
        updatedAt: '2099-01-01T00:00:00.000Z',
        aircraftId: 99,
        depIcao: 'EGLL',
        arrIcao: 'EGKK',
        futureField: 'from a newer app version'
      },
      ['aircraftId']
    )
    expect(result).toEqual({ ok: true, fields: { depIcao: 'EGLL', arrIcao: 'EGKK' } })
  })

  it('refuses a number column holding text, NaN or an infinite value', () => {
    for (const bad of ['5', Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      const result = validateSyncFields(flight, { depIcao: 'EGLL', arrIcao: 'EGKK', fuelOutKg: bad })
      expect(result).toEqual({ ok: false, error: 'invalid flight data: fuelOutKg must be a finite number' })
    }
  })

  it('refuses a fraction or an unsafe number in an integer column', () => {
    expect(validateSyncFields(flight, { pax: 1.5 })).toEqual({
      ok: false,
      error: 'invalid flight data: pax must be a whole number'
    })
    expect(validateSyncFields(landing, { seq: 2 ** 60 })).toEqual({
      ok: false,
      error: 'invalid landing data: seq must be a whole number'
    })
    expect(validateSyncFields(landing, { seq: 2 })).toEqual({ ok: true, fields: { seq: 2 } })
  })

  it("takes a landing's runway source from the two it knows, or none, and refuses any other", () => {
    for (const runwaySource of ['sim', 'database', null])
      expect(validateSyncFields(landing, { runwaySource })).toEqual({ ok: true, fields: { runwaySource } })
    expect(validateSyncFields(landing, { runwaySource: 'moon' }).ok).toBe(false)
  })

  it('refuses text that is not text, and an enum value the column does not allow', () => {
    expect(validateSyncFields(aircraft, { registration: 42 })).toEqual({
      ok: false,
      error: 'invalid aircraft data: registration must be text'
    })
    expect(validateSyncFields(flight, { status: 'exploded' })).toEqual({
      ok: false,
      error: 'invalid flight data: status is not one of the allowed values'
    })
    expect(validateSyncFields(flightInvoice, { serviceGroup: 'fuel' })).toEqual({
      ok: true,
      fields: { serviceGroup: 'fuel' }
    })
  })

  it('refuses null in a NOT NULL column', () => {
    expect(validateSyncFields(aircraft, { registration: null })).toEqual({
      ok: false,
      error: 'invalid aircraft data: registration must not be null'
    })
  })

  it("takes the pilot's own picture at the largest size the app saves", () => {
    const customPhoto = CUSTOM_PHOTO_PREFIX + 'A'.repeat(CUSTOM_PHOTO_MAX_CHARS - CUSTOM_PHOTO_PREFIX.length)
    expect(validateSyncFields(aircraft, { customPhoto })).toEqual({ ok: true, fields: { customPhoto } })
  })

  it('leaves out a picture that is not one and keeps the rest of the aircraft', () => {
    const tooLong = CUSTOM_PHOTO_PREFIX + 'A'.repeat(CUSTOM_PHOTO_MAX_CHARS)
    for (const customPhoto of ['https://example.test/photo.jpg', 'data:text/html;base64,AAAA', tooLong, 7]) {
      expect(validateSyncFields(aircraft, { registration: 'G-ABCD', customPhoto })).toEqual({
        ok: true,
        fields: { registration: 'G-ABCD' }
      })
    }
  })

  it('caps ordinary text but allows a whole OFP in its own column', () => {
    expect(validateSyncFields(aircraft, { operator: 'x'.repeat(65537) })).toEqual({
      ok: false,
      error: 'invalid aircraft data: operator is too long'
    })
    expect(validateSyncFields(aircraft, { operator: 'x'.repeat(65536) }).ok).toBe(true)
    expect(validateSyncFields(flight, { ofpJson: 'x'.repeat(5_000_000) }).ok).toBe(true)
    expect(validateSyncFields(flight, { ofpJson: 'x'.repeat(16 * 1024 * 1024 + 1) })).toEqual({
      ok: false,
      error: 'invalid flight data: ofpJson is too long'
    })
  })

  // A landing's score is worked out from the rest of the row, so a bad one must not cost the landing.
  it.each([
    ['too long', 'x'.repeat(16 * 1024 + 1)],
    ['not text', 87]
  ])('leaves out a landing score that is %s and keeps the row', (_what, scoreJson) => {
    expect(validateSyncFields(landing, { gForce: 1.4, scoreJson })).toEqual({
      ok: true,
      fields: { gForce: 1.4 }
    })
  })
})

describe('a synced photo link (security audit v2.0, A1)', () => {
  const row = { registration: 'G-ABCD', icaoType: 'A320' }

  it.each([
    'file://192.0.2.1/share/x.jpg',
    'file:///etc/passwd',
    'http://example.com/x.jpg',
    'javascript:alert(1)'
  ])('drops %s and keeps the row', (link) => {
    expect(validateSyncFields(aircraft, { ...row, photoUrl: link, photoThumbnailUrl: link })).toEqual({
      ok: true,
      fields: row
    })
  })

  it('keeps https links, and a null that clears one', () => {
    const links = { photoUrl: 'https://airport-data.com/a.jpg', photoThumbnailUrl: null }
    expect(validateSyncFields(aircraft, { ...row, ...links })).toEqual({
      ok: true,
      fields: { ...row, ...links }
    })
  })

  it('keeps Planespotters’ three fields together, or none of them', () => {
    const good = {
      planespottersPhotoUrl: 'https://t.plnspttrs.net/1/a.jpg',
      planespottersPhotographer: 'A. Person',
      planespottersPageUrl: 'https://www.planespotters.net/photo/1'
    }
    expect(validateSyncFields(aircraft, { ...row, ...good })).toEqual({
      ok: true,
      fields: { ...row, ...good }
    })
    expect(
      validateSyncFields(aircraft, { ...row, ...good, planespottersPhotoUrl: 'file://192.0.2.1/x.jpg' })
    ).toEqual({ ok: true, fields: row })
  })
})
