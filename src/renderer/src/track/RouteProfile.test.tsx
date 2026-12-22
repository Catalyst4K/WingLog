import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Waypoint } from '@shared/route'
import { RouteProfile } from './RouteProfile'

const wp = (ident: string, lon: number, altitudeFt: number): Waypoint => ({
  ident,
  lon,
  lat: 0,
  altitudeFt,
  segment: 'enroute'
})
const ROUTE = [wp('EGLL', 0, 83), wp('LAM', 1, 9000), wp('TOC', 3, 35000), wp('KJFK', 6, 13)]

describe('RouteProfile', () => {
  it('draws the plan as a dashed magenta line, with the highest level and the length beside its title', () => {
    render(<RouteProfile waypoints={ROUTE} aircraft={null} altitudeUnit="ft" />)
    expect(screen.getByText('Route profile')).toBeInTheDocument()
    expect(screen.getByText('35,000 ft · 360 nm')).toBeInTheDocument()
    const plan = screen.getByTestId('route-profile-plan')
    expect(plan).toHaveAttribute('stroke', 'var(--plan)')
    expect(plan).toHaveAttribute('stroke-dasharray', '6 4')
    expect(screen.queryByTestId('route-profile-aircraft')).not.toBeInTheDocument()
  })

  it('is a glass panel with no 3 px ink rule', () => {
    render(<RouteProfile waypoints={ROUTE} aircraft={null} altitudeUnit="ft" />)
    const panel = screen.getByTestId('route-profile')
    expect(panel).toHaveClass('glass-panel')
    expect(panel).not.toHaveClass('border-t-[3px]', 'bg-card')
  })

  it('puts the aircraft on it in ink, at its place along the route', () => {
    const { rerender } = render(
      <RouteProfile waypoints={ROUTE} aircraft={{ lon: 1.1, lat: 0, altitudeFt: 9500 }} altitudeUnit="ft" />
    )
    const early = Number(screen.getByTestId('route-profile-aircraft').getAttribute('cx'))
    rerender(
      <RouteProfile waypoints={ROUTE} aircraft={{ lon: 5.9, lat: 0, altitudeFt: 4000 }} altitudeUnit="ft" />
    )
    const late = Number(screen.getByTestId('route-profile-aircraft').getAttribute('cx'))
    expect(late).toBeGreaterThan(early)
    expect(screen.getByTestId('route-profile-aircraft')).toHaveAttribute('fill', 'var(--foreground)')
  })

  it('writes the height in the chosen unit', () => {
    render(<RouteProfile waypoints={ROUTE} aircraft={null} altitudeUnit="m" />)
    expect(screen.getByText('10,668 m · 360 nm')).toBeInTheDocument()
  })

  it('zooms to the stretch around the aircraft, scaling the height to it', async () => {
    const user = userEvent.setup()
    render(
      <RouteProfile waypoints={ROUTE} aircraft={{ lon: 1, lat: 0, altitudeFt: 9000 }} altitudeUnit="ft" />
    )
    expect(screen.getByText('35,000 ft · 360 nm')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '100 nm' }))
    expect(screen.getByRole('button', { name: '100 nm' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/^[0-9,]+ ft · 100 nm$/)).toBeInTheDocument()
    expect(screen.queryByText('35,000 ft · 100 nm')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Whole route' }))
    expect(screen.getByText('35,000 ft · 360 nm')).toBeInTheDocument()
  })

  it('offers no zoom while there is no aircraft to centre on', () => {
    render(<RouteProfile waypoints={ROUTE} aircraft={null} altitudeUnit="ft" />)
    expect(screen.queryByRole('button', { name: '100 nm' })).not.toBeInTheDocument()
  })

  it('draws nothing for a route with no altitude to show', () => {
    const flat = [wp('A', 0, 0), wp('B', 1, 0), wp('C', 2, 0)]
    const { container } = render(<RouteProfile waypoints={flat} aircraft={null} altitudeUnit="ft" />)
    expect(container).toBeEmptyDOMElement()
    expect(
      render(<RouteProfile waypoints={[]} aircraft={null} altitudeUnit="ft" />).container
    ).toBeEmptyDOMElement()
  })
})

describe('RouteProfile step climbs', () => {
  const STEPPED = [
    wp('EGLL', 0, 83),
    wp('TOC', 1, 34000),
    wp('MID', 3, 34000),
    wp('STEP', 4, 36000),
    wp('END', 6, 36000),
    wp('KJFK', 8, 13)
  ]

  const labels = (): (string | null)[] =>
    screen.queryAllByTestId('route-profile-step-label').map((label) => label.textContent)

  it('marks where each planned step climb starts with an up arrow, labelled with its fix and the level it climbs to', () => {
    render(<RouteProfile waypoints={STEPPED} aircraft={null} altitudeUnit="ft" />)
    expect(screen.getAllByTestId('route-profile-step')).toHaveLength(1)
    expect(screen.getByRole('button', { name: /^Step climb at MID to 36,000.ft$/ })).toBeInTheDocument()
    expect(labels()).toEqual([expect.stringMatching(/^MID ↑ 36,000.ft$/)])
  })

  it('writes the label in the chosen unit', () => {
    render(<RouteProfile waypoints={STEPPED} aircraft={null} altitudeUnit="m" />)
    expect(labels()).toEqual([expect.stringMatching(/^MID ↑ 10,973.m$/)])
  })

  it('gives the level alone for a step at an unnamed fix', () => {
    const unnamed = STEPPED.map((w) => (w.ident === 'MID' ? { ...w, ident: '' } : w))
    render(<RouteProfile waypoints={unnamed} aircraft={null} altitudeUnit="ft" />)
    expect(screen.getByRole('button', { name: /^Step climb to 36,000.ft$/ })).toBeInTheDocument()
    expect(labels()).toEqual([expect.stringMatching(/^↑ 36,000.ft$/)])
  })

  // Two steps a short leg apart on a long route: their labels can't both fit beside each other.
  const CLOSE = [
    wp('EGLL', 0, 83),
    wp('TOC', 2, 32000),
    wp('FIRST', 20, 32000),
    wp('UP', 20.3, 34000),
    wp('SECND', 20.6, 34000),
    wp('UPTWO', 20.9, 36000),
    wp('END', 60, 36000),
    wp('KJFK', 64, 13)
  ]

  it.each(['hover', 'focus', 'tap'])(
    'shows a label with no room beside its neighbour on %s, in the neighbour’s place',
    async (how) => {
      const user = userEvent.setup()
      render(<RouteProfile waypoints={CLOSE} aircraft={null} altitudeUnit="ft" />)
      expect(labels()).toEqual([expect.stringMatching(/^FIRST /)])
      const second = screen.getByRole('button', { name: /at SECND/ })
      if (how === 'hover') await user.hover(second)
      else if (how === 'tap') await user.pointer({ keys: '[TouchA]', target: second })
      else {
        await user.tab()
        await user.tab()
        expect(second).toHaveFocus()
      }
      expect(labels()).toEqual([expect.stringMatching(/^SECND ↑ 36,000.ft$/)])
      if (how === 'focus') await user.tab()
      else await user.unhover(second)
      if (how !== 'tap') expect(labels()).toEqual([expect.stringMatching(/^FIRST /)])
    }
  )

  it('keeps the labels of the steps inside a zoomed stretch, the ones at its edges within the row', async () => {
    const user = userEvent.setup()
    render(
      <RouteProfile waypoints={STEPPED} aircraft={{ lon: 3, lat: 0, altitudeFt: 34000 }} altitudeUnit="ft" />
    )
    await user.click(screen.getByRole('button', { name: '100 nm' }))
    const [label] = screen.getAllByTestId('route-profile-step-label')
    expect(Number.parseFloat(label!.style.left)).toBeGreaterThanOrEqual(0)
    expect(label).toHaveTextContent('MID')
  })

  it('draws no arrow, and no row for labels, on a route without a step climb', () => {
    render(<RouteProfile waypoints={ROUTE} aircraft={null} altitudeUnit="ft" />)
    expect(screen.queryByTestId('route-profile-step')).not.toBeInTheDocument()
    expect(screen.queryByTestId('route-profile-step-label')).not.toBeInTheDocument()
  })

  it('keeps the zoom buttons low, no taller than the words beside them', () => {
    render(
      <RouteProfile waypoints={STEPPED} aircraft={{ lon: 1, lat: 0, altitudeFt: 9000 }} altitudeUnit="ft" />
    )
    expect(screen.getByRole('button', { name: '100 nm' })).toHaveClass('h-6')
  })
})
