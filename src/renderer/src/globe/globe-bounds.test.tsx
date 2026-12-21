import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { clearGlobeBounds, fittingGlobeBounds } from './globe-bounds'

/** Gives an element the size and place it would have on screen (jsdom lays nothing out). */
function place(element: HTMLElement, left: number, width: number, height: number): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, 0, width, height))
  Object.defineProperties(element, { clientWidth: { value: width }, clientHeight: { value: height } })
}

describe('a very wide list page', () => {
  it('labels airports up to the page’s edge, and frames a selected route beside the list', () => {
    render(
      <div data-testid="list-page">
        <div data-testid="globe" />
        <div data-testid="list-column" />
      </div>
    )
    const globe = screen.getByTestId('globe')
    place(globe, 0, 2200, 822)
    place(screen.getByTestId('list-column'), 316, 860, 790)
    expect(clearGlobeBounds(globe)).toEqual({ left: 1184, top: 8, right: 2192, bottom: 814 })
    expect(fittingGlobeBounds(globe)).toEqual({ left: 1184, top: 8, right: 1892, bottom: 814 })
  })
})
