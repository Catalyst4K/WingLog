import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LIST_ROW_CLASS, listRowProps } from './list-row'

function Row(props: {
  onOpen: () => void
  pinned?: boolean
  onPointerEnter?: () => void
}): React.JSX.Element {
  const focus = props.onPointerEnter
    ? { onPointerEnter: props.onPointerEnter, onPointerLeave: () => {}, onFocus: () => {}, onBlur: () => {} }
    : undefined
  return (
    <div
      data-testid="row"
      className={LIST_ROW_CLASS}
      {...listRowProps({ onOpen: props.onOpen, focus, pinned: props.pinned ?? false })}
    >
      B-HSL <button type="button">Replaced by B-HSM</button>
    </div>
  )
}

describe('listRowProps', () => {
  it('opens on a click and on Enter, and can be reached from the keyboard', () => {
    const onOpen = vi.fn()
    render(<Row onOpen={onOpen} />)
    const row = screen.getByTestId('row')
    expect(row).toHaveAttribute('tabindex', '0')
    fireEvent.click(row)
    fireEvent.keyDown(row, { key: 'Enter' })
    fireEvent.keyDown(row, { key: 'a' })
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('leaves Enter on a button inside the row to that button', () => {
    const onOpen = vi.fn()
    render(<Row onOpen={onOpen} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' })
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('marks the pinned row and passes the globe’s handlers through', () => {
    const onPointerEnter = vi.fn()
    render(<Row onOpen={() => {}} pinned onPointerEnter={onPointerEnter} />)
    const row = screen.getByTestId('row')
    expect(row).toHaveAttribute('data-pinned', 'true')
    expect(row).toHaveAttribute('data-turns-globe', 'true')
    fireEvent.pointerEnter(row)
    expect(onPointerEnter).toHaveBeenCalled()
  })

  it('says the row does not turn the globe until it has its handlers', () => {
    render(<Row onOpen={() => {}} />)
    expect(screen.getByTestId('row')).toHaveAttribute('data-turns-globe', 'false')
  })
})
