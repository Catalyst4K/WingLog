import { describe, expect, it } from 'vitest'
import { globePalette } from './globe-palette'
import { plainSky, skyAtMinute } from '../sky/sky-colours'

/** The five stops of the day, in minutes. */
const STOPS = [360, 480, 780, 1140, 1320]

describe('globePalette', () => {
  it('gives the approved colours at 13:00 in light and 22:00 in dark', () => {
    expect(globePalette(false, 780)).toMatchObject({
      seaLit: '#96C0E0',
      seaDeep: '#6D98BE',
      land: '#F6F5F1',
      coast: 'rgba(110, 141, 166, 0.75)',
      shadow: 'rgba(71, 93, 126, 0.25)'
    })
    expect(globePalette(true, 1320)).toMatchObject({
      seaLit: '#274364',
      seaDeep: '#0D182B',
      land: '#333A44',
      glow: 'rgba(109, 137, 168, 0.225)'
    })
  })

  it.each([false, true])('has its own sea at each stop of the day (dark: %s)', (dark) => {
    const seas = STOPS.map((minute) => globePalette(dark, minute).seaLit)
    expect(new Set(seas).size).toBe(STOPS.length)
  })

  it('takes the plain sky’s hour when the background is Plain', () => {
    expect(globePalette(false, null)).toEqual(globePalette(false, 480))
    expect(globePalette(true, null)).toEqual(globePalette(true, 1320))
    expect(skyAtMinute(480, false)).toEqual(plainSky(false))
    expect(skyAtMinute(1320, true)).toEqual(plainSky(true))
  })

  it.each([false, true])('fades the glow, shadow and shading to their own colours (dark: %s)', (dark) => {
    const palette = globePalette(dark, 780)
    const rgb = (colour: string): string => colour.slice(0, colour.lastIndexOf(','))
    for (const [full, clear] of [
      [palette.glow, palette.glowClear],
      [palette.shadow, palette.shadowClear],
      [palette.shade, palette.shadeClear]
    ]) {
      expect(rgb(clear)).toBe(rgb(full))
      expect(clear).toMatch(/, 0\)$/)
    }
  })
})
