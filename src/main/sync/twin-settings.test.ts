import { describe, expect, it } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createDb, type WingLogDb } from '../db/client'
import {
  getAltitudeUnit,
  getLandingDistanceUnit,
  getSimbriefUsername,
  getWeightUnit,
  getWindSpeedUnit,
  setSimbriefUsername,
  setWeightUnit
} from '../db/settings-repo'
import {
  parseTwinSettings,
  readTwinSettings,
  simPcSettingsWanted,
  storeTwinSettings,
  wantSimPcSettings,
  type TwinSettings
} from './twin-settings'

function freshDb(): WingLogDb {
  const { db } = createDb(':memory:')
  migrate(db, { migrationsFolder: 'drizzle' })
  return db
}

const SIM_PC: TwinSettings = {
  simbriefUsername: 'example-pilot',
  weightUnit: 'kg',
  altitudeUnit: 'hybrid',
  windSpeedUnit: 'mps',
  landingDistanceUnit: 'm'
}

describe('readTwinSettings', () => {
  it('gives the username and the units the sim PC shows, chosen or not', () => {
    const db = freshDb()
    expect(readTwinSettings(db)).toEqual({
      simbriefUsername: null,
      weightUnit: 'lb',
      altitudeUnit: 'ft',
      windSpeedUnit: 'kt',
      landingDistanceUnit: 'ft'
    })
    setSimbriefUsername(db, 'example-pilot')
    setWeightUnit(db, 'kg')
    expect(readTwinSettings(db)).toMatchObject({ simbriefUsername: 'example-pilot', weightUnit: 'kg' })
  })
})

describe('readTwinSettings with a username the other computer would refuse', () => {
  it.each(['', 'x'.repeat(65), 'a\tb'])('leaves it out and still gives the units (%j)', (username) => {
    const db = freshDb()
    setSimbriefUsername(db, username)
    expect(parseTwinSettings(readTwinSettings(db))).toMatchObject({
      simbriefUsername: null,
      weightUnit: 'lb'
    })
  })
})

describe('parseTwinSettings', () => {
  it('takes a whole, well-formed answer, with or without a username', () => {
    expect(parseTwinSettings(SIM_PC)).toEqual(SIM_PC)
    expect(parseTwinSettings({ ...SIM_PC, simbriefUsername: null })?.simbriefUsername).toBeNull()
  })

  it('drops anything else the answer carries', () => {
    expect(parseTwinSettings({ ...SIM_PC, theme: 'dark' })).toEqual(SIM_PC)
  })

  it.each([
    ['nothing', null],
    ['text', 'kg'],
    ['an unknown weight unit', { ...SIM_PC, weightUnit: 'stone' }],
    ['an unknown altitude unit', { ...SIM_PC, altitudeUnit: 'fathoms' }],
    ['an unknown wind speed unit', { ...SIM_PC, windSpeedUnit: 'mph' }],
    ['a missing landing distance unit', { ...SIM_PC, landingDistanceUnit: undefined }],
    ['a username that is not text', { ...SIM_PC, simbriefUsername: 42 }],
    ['an empty username', { ...SIM_PC, simbriefUsername: '' }],
    ['a username that is far too long', { ...SIM_PC, simbriefUsername: 'x'.repeat(65) }],
    ['a username with a line break', { ...SIM_PC, simbriefUsername: 'a\nb' }]
  ])('refuses %s', (_name, value) => {
    expect(parseTwinSettings(value)).toBeNull()
  })
})

describe('storeTwinSettings', () => {
  it('fills what this computer has none of', () => {
    const db = freshDb()
    wantSimPcSettings(db)
    storeTwinSettings(db, SIM_PC)
    expect(getSimbriefUsername(db)).toBe('example-pilot')
    expect(getWeightUnit(db)).toBe('kg')
    expect(getAltitudeUnit(db)).toBe('hybrid')
    expect(getWindSpeedUnit(db)).toBe('mps')
    expect(getLandingDistanceUnit(db)).toBe('m')
    expect(simPcSettingsWanted(db)).toBe(false)
  })

  it('keeps what this computer already has', () => {
    const db = freshDb()
    setSimbriefUsername(db, 'own-name')
    setWeightUnit(db, 'lb')
    storeTwinSettings(db, SIM_PC)
    expect(getSimbriefUsername(db)).toBe('own-name')
    expect(getWeightUnit(db)).toBe('lb')
    expect(getAltitudeUnit(db)).toBe('hybrid')
  })

  it('stores no username when the sim PC has none', () => {
    const db = freshDb()
    storeTwinSettings(db, { ...SIM_PC, simbriefUsername: null })
    expect(getSimbriefUsername(db)).toBeUndefined()
  })
})
