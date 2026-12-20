import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'

test('add a UTC departure and prefill Dispatch from Schedule', async () => {
  const { window, cleanup } = await launchApp()
  try {
    await window.getByRole('tab', { name: 'Fleet' }).click()
    await window.getByRole('button', { name: 'New aircraft' }).click()
    await window.getByRole('textbox').first().fill('G-SCHED')
    await window.getByPlaceholder('e.g. A350, Boeing, B77W, or type an ICAO code').fill('A320')
    await window.getByRole('button', { name: 'Save', exact: true }).click()
    await window.getByRole('tab', { name: 'Schedule' }).click()
    await window.getByRole('button', { name: 'Add a flight' }).click()
    const sheet = window.getByRole('dialog')
    await sheet.getByLabel('From (ICAO)', { exact: true }).fill('EGLL')
    await sheet.getByLabel('To (ICAO)', { exact: true }).fill('EGCC')
    await sheet.getByLabel('Flight number').fill('02')
    await sheet.getByLabel('Out (UTC)').fill('2031-04-05T07:30')
    await sheet.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(window.getByText('07:30', { exact: true })).toBeVisible()
    await window.getByRole('button', { name: 'Fly now' }).click()
    await expect(window.getByRole('tab', { name: 'Dispatch' })).toHaveAttribute('aria-selected', 'true')
    await expect(window.getByText('G-SCHED', { exact: false }).first()).toBeVisible()
    await window.getByRole('tab', { name: 'Schedule' }).click()
    await expect(window.getByRole('button', { name: 'Fly now' })).toBeVisible()
  } finally {
    await cleanup()
  }
})
