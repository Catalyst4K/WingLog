import { expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { buildStandPicture } from '@shared/stand-picture'
import { StandPicture } from './StandPicture'

const mine = { name: 'N6', number: 6, lat: 1, lon: 1, suffix: 0, headingDeg: 0 }
const next = { ...mine, name: 'N7', number: 7, lon: 1.0005 }
const jetway = {
  id: 'OperateJetways',
  displayName: 'Jetway',
  state: 'completed',
  stateText: '',
  icon: '',
  canTrigger: false,
  canBypass: false,
  statusText: '',
  progressText: '',
  detail: { phase: 'docked' }
}
it('shows a docked or folded jetway at a terminal and omits it on a remote apron', () => {
  const geometry = buildStandPicture(mine, [mine, next])
  const { container, rerender } = render(
    <StandPicture geometry={geometry} services={[jetway]} area="T1 North" />
  )
  expect(container).toHaveTextContent('N7')
  expect(container).toHaveTextContent('T1 NORTH')
  const docked = container.querySelector('[data-jetway="docked"]')
  expect(docked?.querySelector('circle')).toHaveAttribute('cx', '-13')
  expect(docked?.querySelector('rect')).toHaveAttribute('rx', '.35')
  expect(container.querySelectorAll('[data-jetway="folded"]')).toHaveLength(1)
  rerender(<StandPicture geometry={geometry} services={[]} />)
  expect(container.querySelectorAll('[data-jetway="folded"]')).toHaveLength(2)
  expect(container.querySelector('[data-jetway="docked"]')).toBeNull()
  rerender(<StandPicture geometry={buildStandPicture(mine, [mine])} services={[jetway]} />)
  expect(container.querySelector('[data-jetway]')).toBeNull()
  expect(container).toHaveTextContent('N6')
  expect(container).not.toHaveTextContent('Jetway')
})

it('moves the same bridge and cabin around a fixed hinge when the GSX phase changes', () => {
  const geometry = buildStandPicture(mine, [mine, next])
  const { container, rerender } = render(<StandPicture geometry={geometry} services={[]} />)
  const bridge = container.querySelectorAll('[data-jetway]')[1]
  const arm = bridge.querySelector('g > g[style]')
  const cabin = bridge.querySelector('rect')?.parentElement
  const before = arm?.getAttribute('style')
  const folded = cabin?.getAttribute('style')
  expect(folded).toContain('rotate(0rad)')
  rerender(<StandPicture geometry={geometry} services={[jetway]} />)
  expect(container.querySelector('[data-jetway="docked"]')).toBe(bridge)
  expect(arm?.getAttribute('style')).not.toBe(before)
  const angle = arm?.getAttribute('style')?.match(/rotate\(([^)]+)\)/)?.[1]
  expect(cabin?.getAttribute('style')).toContain(`rotate(-${angle})`)
  expect(arm).toHaveClass('motion-safe:transition-transform')
  rerender(<StandPicture geometry={geometry} services={[{ ...jetway, detail: { phase: 'undocking' } }]} />)
  expect(cabin?.getAttribute('style')).toBe(folded)
})

it('stacks both L1 services and locates rear-only cargo behind the wing', () => {
  const geometry = buildStandPicture(mine, [mine, next])
  const rear = { hold: 'rear', unit: 'ULDs', done: 3, total: 6, trip: 1, trips: 2, train: 'idle' }
  const services = [
    { ...jetway, id: 'Deboarding', displayName: 'Deboarding' },
    { ...jetway, id: 'Boarding', displayName: 'Boarding', state: 'performing', detail: { cargo: [rear] } }
  ]
  const { getByText } = render(<StandPicture geometry={geometry} services={services} />)
  const door = getByText('Deboarding · L1').parentElement?.parentElement
  expect(door).toHaveClass('flex-col')
  expect(door).toContainElement(getByText('Boarding · L1'))
  expect(door?.querySelectorAll('[data-slot="status-light"]')).toHaveLength(2)
  const hold = getByText('rear 3/6').parentElement?.parentElement
  expect(parseFloat(hold?.style.top ?? '')).toBeGreaterThan(50)
})
