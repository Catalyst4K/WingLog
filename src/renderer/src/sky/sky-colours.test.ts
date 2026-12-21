import { describe, expect, it } from 'vitest'
import { plainSky, skyAtMinute, skyColours, skyGradient } from './sky-colours'

const at = (hours: number, minutes = 0): Date => new Date(2026, 11, 19, hours, minutes)

describe('skyColours', () => {
  it('is exactly each stop’s colours at the stop’s time, in light', () => {
    expect(skyColours(at(6), false)).toEqual({ top: '#C6CFE8', middle: '#EADCE2', horizon: '#F6D3BA' })
    expect(skyColours(at(8), false)).toEqual({ top: '#BBD6EC', middle: '#E3E9EC', horizon: '#F3D9BD' })
    expect(skyColours(at(13), false)).toEqual({ top: '#A8CBEA', middle: '#D9E7F1', horizon: '#EDF1EE' })
    expect(skyColours(at(19), false)).toEqual({ top: '#B5BCDD', middle: '#E8D2D8', horizon: '#F3C4A6' })
    expect(skyColours(at(22), false)).toEqual({ top: '#B2BCD6', middle: '#D4D9E6', horizon: '#E1DEEA' })
  })

  it('is exactly each stop’s colours at the stop’s time, in dark', () => {
    expect(skyColours(at(6), true)).toEqual({ top: '#121933', middle: '#352C49', horizon: '#66474A' })
    expect(skyColours(at(8), true)).toEqual({ top: '#0F2239', middle: '#1A3450', horizon: '#3A4253' })
    expect(skyColours(at(13), true)).toEqual({ top: '#0D2540', middle: '#183A5C', horizon: '#24496A' })
    expect(skyColours(at(19), true)).toEqual({ top: '#111633', middle: '#372641', horizon: '#653934' })
    expect(skyColours(at(22), true)).toEqual({ top: '#070C16', middle: '#14223A', horizon: '#2E2B48' })
  })

  it('blends each colour by the minutes between two stops: 07:00 is halfway from dawn to morning', () => {
    // top: C6CFE8 → BBD6EC, so each channel sits half way (a .5 rounds up).
    expect(skyColours(at(7), false)).toEqual({ top: '#C1D3EA', middle: '#E7E3E7', horizon: '#F5D6BC' })
  })

  it('blends from the minute, not the hour: 10:30 is half way from 08:00 to 13:00', () => {
    // top BBD6EC → A8CBEA over 300 minutes; at 150 each channel is the average, rounded half up (B2D1EB).
    expect(skyColours(at(10, 30), false).top).toBe('#B2D1EB')
  })

  it('runs night into dawn across midnight: 23:00, midnight and just before 06:00', () => {
    expect(skyColours(at(23), false).top).toBe('#B5BED8')
    expect(skyColours(at(0), false).top).toBe('#B7C1DB')
    expect(skyColours(at(0), true).top).toBe('#0A0F1D')
    expect(skyColours(at(5, 59), false).top).toBe('#C6CFE8')
  })

  it('keeps the theme’s lightness at every hour: light stays pale at night, dark stays deep at midday', () => {
    const brightness = (hex: string): number =>
      [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0) / 3
    for (let hour = 0; hour < 24; hour++) {
      expect(brightness(skyColours(at(hour), false).top), `light ${hour}:00`).toBeGreaterThan(150)
      expect(brightness(skyColours(at(hour), true).top), `dark ${hour}:00`).toBeLessThan(60)
    }
  })

  it('always returns three well-formed colours, for every minute of the day', () => {
    for (let minute = 0; minute < 1440; minute++) {
      for (const dark of [false, true]) {
        const sky = skyAtMinute(minute, dark)
        for (const colour of [sky.top, sky.middle, sky.horizon]) expect(colour).toMatch(/^#[0-9A-F]{6}$/)
      }
    }
  })
})

describe('plainSky', () => {
  it('holds the 08:00 sky in light and the 22:00 sky in dark', () => {
    expect(plainSky(false)).toEqual(skyColours(at(8), false))
    expect(plainSky(true)).toEqual(skyColours(at(22), true))
  })
})

describe('skyGradient', () => {
  it('is a vertical gradient with the middle colour at 55 %', () => {
    expect(skyGradient({ top: '#111111', middle: '#222222', horizon: '#333333' })).toBe(
      'linear-gradient(to bottom, #111111 0%, #222222 55%, #333333 100%)'
    )
  })
})
