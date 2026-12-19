import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ListColumn } from './ListColumn'

describe('ListColumn', () => {
  it('holds the list in a glass column, with the count card beside it', () => {
    render(
      <ListColumn label="Fleet list" countCard={<span>12 aircraft</span>}>
        <p>the list</p>
      </ListColumn>
    )
    const column = screen.getByRole('region', { name: 'Fleet list' })
    expect(column).toHaveClass('glass-panel', 'w-[724px]')
    expect(column).toHaveTextContent('the list')
    expect(screen.getByTestId('list-count-card')).toHaveTextContent('12 aircraft')
  })

  it('takes the page’s width and drops the count card when wide (Stats)', () => {
    render(
      <ListColumn wide label="Stats" countCard={<span>12 aircraft</span>}>
        <p>the stats</p>
      </ListColumn>
    )
    const column = screen.getByTestId('list-column')
    expect(column).toHaveClass('right-4')
    expect(column).not.toHaveClass('w-[724px]')
    expect(screen.queryByTestId('list-count-card')).not.toBeInTheDocument()
  })

  it('has no count card when it is given none', () => {
    render(<ListColumn>the list</ListColumn>)
    expect(screen.queryByTestId('list-count-card')).not.toBeInTheDocument()
  })
})
