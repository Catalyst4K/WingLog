import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useRoomBesideTabs, useTabsWrap } from './use-tabs-wrap'

/** The width the tabs need for one line, by what they say. */
const NEEDED: Record<string, number> = { long: 1040, short: 700 }
const realMatchMedia = window.matchMedia
let resize: () => void
let lists: { query: string; target: EventTarget }[]

function setWidth(width: number): void {
  window.innerWidth = width
  for (const { target } of lists) target.dispatchEvent(new Event('change'))
  resize()
}

function Tabs(props: { tabs: string; isMeasuring?: boolean }): React.JSX.Element {
  const listRef = useRef<HTMLDivElement>(null)
  const wraps = useTabsWrap(listRef, props.tabs, props.isMeasuring)
  return (
    <div ref={listRef} data-testid="list" data-folded={wraps} data-tabs={props.tabs}>
      <span />
      <span />
    </div>
  )
}

beforeEach(() => {
  lists = []
  window.matchMedia = (query) => {
    const target = new EventTarget()
    lists.push({ query, target })
    return Object.defineProperties(target, {
      matches: { get: () => window.innerWidth <= Number(/\d+/.exec(query)![0]) }
    }) as MediaQueryList
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe(): void {
        resize()
      }
      disconnect(): void {}
    }
  )
  // The last tab drops to a second line when the unfolded tabs need more than the window.
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    const list = this.parentElement!
    const wrapped = list.dataset.folded === 'false' && window.innerWidth < NEEDED[list.dataset.tabs!]!
    return this === list.lastElementChild && wrapped ? 56 : 0
  })
})
afterEach(() => {
  window.matchMedia = realMatchMedia
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('folds while the tabs would need a second line, and unfolds once they fit', () => {
  window.innerWidth = 900
  const { rerender } = render(<Tabs tabs="long" />)
  const folded = (): string | undefined => screen.getByTestId('list').dataset.folded
  expect(folded()).toBe('true')
  act(() => setWidth(1000))
  expect(folded()).toBe('true')
  act(() => setWidth(1100))
  expect(folded()).toBe('false')
  act(() => setWidth(900))
  expect(folded()).toBe('true')
  // Another language, or a tab turned off: measured afresh.
  rerender(<Tabs tabs="short" />)
  expect(folded()).toBe('false')
})

it('measures nothing until it is asked to', () => {
  window.innerWidth = 900
  const { rerender } = render(<Tabs tabs="long" isMeasuring={false} />)
  expect(screen.getByTestId('list').dataset.folded).toBe('false')
  rerender(<Tabs tabs="long" />)
  expect(screen.getByTestId('list').dataset.folded).toBe('true')
})

it('tells a badge that comes or goes, and the window’s buttons going away in full screen', () => {
  const overlay = Object.assign(new EventTarget(), { visible: true })
  Object.defineProperty(navigator, 'windowControlsOverlay', { value: overlay, configurable: true })
  const badges = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(60)
  function Room(): React.JSX.Element {
    const ref = useRef<HTMLDivElement>(null)
    return (
      <div ref={ref} data-testid="room">
        {useRoomBesideTabs(ref)}
      </div>
    )
  }
  render(<Room />)
  const room = (): string => screen.getByTestId('room').textContent
  expect(room()).toBe('60 true')
  badges.mockReturnValue(190)
  act(() => resize())
  expect(room()).toBe('190 true')
  overlay.visible = false
  act(() => void overlay.dispatchEvent(new Event('geometrychange')))
  expect(room()).toBe('190 false')
  Object.defineProperty(navigator, 'windowControlsOverlay', { value: undefined, configurable: true })
})
