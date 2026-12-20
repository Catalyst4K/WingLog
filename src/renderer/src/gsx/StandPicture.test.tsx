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
  const { container, rerender } = render(<StandPicture geometry={geometry} services={[jetway]} />)
  expect(container).toHaveTextContent('N7')
  expect(container.querySelector('[data-jetway="docked"]')).toBeInTheDocument()
  rerender(<StandPicture geometry={geometry} services={[]} />)
  expect(container.querySelector('[data-jetway="folded"]')).toBeInTheDocument()
  rerender(<StandPicture geometry={buildStandPicture(mine, [mine])} services={[jetway]} />)
  expect(container.querySelector('[data-jetway]')).toBeNull()
  expect(container).toHaveTextContent('N6')
  expect(container).not.toHaveTextContent('Jetway')
})
