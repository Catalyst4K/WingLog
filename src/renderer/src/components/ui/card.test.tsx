import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Card, CardContent } from './card'

describe('Card', () => {
  it('is a glass panel with no 3 px ink rule and no flat card fill', () => {
    render(
      <Card>
        <CardContent>Fuel</CardContent>
      </Card>
    )
    const card = screen.getByText('Fuel').closest('[data-slot="card"]')
    expect(card).toHaveClass('glass-panel')
    expect(card).not.toHaveClass('border-t-[3px]', 'border-foreground', 'bg-card')
  })

  it('keeps a caller’s own classes beside the glass', () => {
    render(<Card className="mt-4">Row</Card>)
    expect(screen.getByText('Row')).toHaveClass('glass-panel', 'mt-4')
  })
})
