import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { FeatureSwitch } from './FeatureSwitch'

it('keeps its accessible name and focus as Space changes the checked state', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  const { rerender } = render(<FeatureSwitch label="Taxi chart" enabled={false} onChange={onChange} />)
  const control = screen.getByRole('switch', { name: 'Taxi chart' })
  expect(control).not.toBeChecked()
  await user.tab()
  expect(control).toHaveFocus()
  await user.keyboard(' ')
  expect(onChange).toHaveBeenLastCalledWith(true)

  rerender(<FeatureSwitch label="Taxi chart" enabled onChange={onChange} />)
  expect(control).toHaveFocus()
  expect(control).toBeChecked()
  await user.keyboard(' ')
  expect(onChange).toHaveBeenLastCalledWith(false)
})

it('reports the checked state and does not fire a disabled switch', async () => {
  const onChange = vi.fn()
  render(<FeatureSwitch label="Sim traffic" enabled disabled compact onChange={onChange} />)
  const control = screen.getByRole('switch', { name: 'Sim traffic' })
  expect(control).toBeChecked()
  expect(control).toBeDisabled()
  await userEvent.click(control)
  expect(onChange).not.toHaveBeenCalled()
})
