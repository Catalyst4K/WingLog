/** Board 24's basemap colours and the existing colours used by Plain. */

import { describe, expect, it } from 'vitest'
import { basemapTones } from './map-palette'

describe('basemapTones', () => {
  it.each([
    [6, '#C9CCE2', '#F4ECE6', '#A7A9C2', '#1F2541', '#24211F', '#45425A'],
    [8, '#B4D1E6', '#F1EEE6', '#8FA6B6', '#17314A', '#1E1E1B', '#3B4044'],
    [13, '#A6CDE9', '#F3F2EC', '#86A8BF', '#173B5E', '#20211E', '#3D4A55'],
    [19, '#BDBBD9', '#F4E7DE', '#A5A0BE', '#2A2140', '#251F1F', '#4A3E52'],
    [22, '#B4BDD6', '#E9E8EF', '#9AA3BC', '#0E1A2E', '#1A1A1C', '#2F3644']
  ])('matches board 24 at %i:00 in both themes', (hour, sea, land, coast, darkSea, darkLand, darkCoast) => {
    expect(basemapTones(false, hour * 60)).toEqual({ sea, land, coast })
    expect(basemapTones(true, hour * 60)).toEqual({ sea: darkSea, land: darkLand, coast: darkCoast })
  })

  it('blends each colour halfway from dawn to morning', () => {
    expect(basemapTones(false, 7 * 60)).toEqual({ sea: '#BFCFE4', land: '#F3EDE6', coast: '#9BA8BC' })
  })

  it('continues from night to dawn across midnight', () => {
    expect(basemapTones(true, 2 * 60)).toEqual({ sea: '#172038', land: '#1F1E1E', coast: '#3A3C4F' })
  })

  it('uses the original map colours in Plain in both themes', () => {
    expect(basemapTones(false, null)).toEqual({ sea: '#b4d1e6', land: '#f1eee6' })
    expect(basemapTones(true, null)).toEqual({ sea: '#17314a', land: '#1e1e1b' })
  })
})
