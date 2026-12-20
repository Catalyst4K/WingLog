import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RouteLegend } from './RouteLegend'

describe('RouteLegend', () => {
  it('says Planned and Flown for a flight with a plan', () => {
    render(<RouteLegend approximate={false} estimated={false} />)
    expect(screen.getByTestId('route-legend')).toHaveTextContent(/^PlannedFlown$/)
  })

  it('adds Estimated once gaps are filled from the plan', () => {
    render(<RouteLegend approximate={false} estimated />)
    expect(screen.getByTestId('route-legend')).toHaveTextContent(/^PlannedFlownEstimated$/)
  })

  it('says the route is approximate in place of Planned, with no flight plan', () => {
    render(<RouteLegend approximate estimated={false} />)
    const legend = screen.getByTestId('route-legend')
    expect(legend).toHaveTextContent('Approximate route — no flight plan on file for this flight')
    expect(legend).not.toHaveTextContent('Planned')
    expect(legend).toHaveTextContent('Flown')
  })
})
