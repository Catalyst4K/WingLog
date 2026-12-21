import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ListColumn } from './ListColumn'

describe('ListColumn', () => {
  it('holds the list in a glass column, with space reserved for the count in its header', () => {
    render(
      <ListColumn label="Fleet list" countCard={<span>12 aircraft</span>}>
        <p>the list</p>
      </ListColumn>
    )
    const column = screen.getByRole('region', { name: 'Fleet list' })
    expect(column).toHaveClass('glass-panel', 'w-[clamp(688px,57%,860px)]')
    expect(column).toHaveTextContent('the list')
    expect(column).toContainElement(screen.getByTestId('list-count-card'))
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
    expect(column).not.toHaveClass('w-[clamp(688px,57%,860px)]')
    expect(screen.queryByTestId('list-count-card')).not.toBeInTheDocument()
  })

  it('has no count card when it is given none', () => {
    render(<ListColumn>the list</ListColumn>)
    expect(screen.queryByTestId('list-count-card')).not.toBeInTheDocument()
  })

  it('keeps the header above the list, which scrolls on its own, and is as tall as its list up to the page', () => {
    render(
      <ListColumn header={<p>the tabs</p>}>
        <p>the list</p>
      </ListColumn>
    )
    const column = screen.getByTestId('list-column')
    expect(column).toHaveClass('absolute', 'max-h-[calc(100%-2rem)]')
    expect(column).not.toHaveClass('bottom-4')
    expect(column.firstElementChild).toHaveTextContent('the tabs')
    expect(screen.getByTestId('list-column-body')).toHaveClass('overflow-y-auto')
    expect(screen.getByTestId('list-column-body')).toHaveTextContent('the list')
  })

  it('sits in the page’s flow with the totals inside it in a narrow window, the page scrolling instead', () => {
    render(
      <ListColumn narrow countCard={<span>12 aircraft</span>}>
        <p>the list</p>
      </ListColumn>
    )
    const column = screen.getByTestId('list-column')
    expect(column).toHaveClass('relative')
    expect(column).not.toHaveClass('absolute')
    expect(screen.getByTestId('list-column-body')).not.toHaveClass('overflow-y-auto')
    expect(column).toContainElement(screen.getByTestId('list-count-card'))
  })
})
