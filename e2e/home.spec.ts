import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'

/**
 * Home as the first page (DevVault Projects/WingLog/plans/home-page.md, step 2): a fresh
 * install opens on it, its empty logbook shown as the page at zero with Open Dispatch
 * first, the totals open the Logbook's Stats tab, and a launch with a flight planned opens
 * on Track instead.
 */
test('a fresh install opens on Home at zero, and its totals open the Stats tab', async () => {
  const { window, cleanup } = await launchApp()
  try {
    await expect(window.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
    const totals = window.getByRole('button', { name: /flights/ })
    await expect(totals).toContainText('Your records start with your first flight')
    await expect(window.getByRole('img', { name: '0 routes on the globe' })).toBeVisible()
    await expect(
      window.getByText('None yet. Plan your first flight in Dispatch, then fly it with WingLog open.')
    ).toBeVisible()

    await window.getByRole('button', { name: 'Open Dispatch' }).click()
    await expect(window.getByRole('tab', { name: 'Dispatch' })).toHaveAttribute('aria-selected', 'true')

    await window.getByRole('tab', { name: 'Home' }).click()
    await totals.click()
    await expect(window.getByRole('tab', { name: 'Logbook' })).toHaveAttribute('aria-selected', 'true')
    await expect(window.getByRole('tab', { name: 'Stats' })).toHaveAttribute('aria-selected', 'true')
    await expect(window.getByText('Records and charts start with your first flight.')).toBeVisible()
  } finally {
    await cleanup()
  }
})

test('a launch with a flight planned opens on Track, and Home shows it as the flight now', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-home-'))
  try {
    const first = await launchApp({ userDataDir })
    try {
      await first.window.evaluate(async () => {
        const aircraft = await window.winglog.aircraftCreate({ registration: 'G-HOME', icaoType: 'A320' })
        await window.winglog.flightCreate({ aircraftId: aircraft.id, depIcao: 'EGLL', arrIcao: 'EGCC' })
      })
    } finally {
      await first.cleanup()
    }

    const second = await launchApp({ userDataDir })
    try {
      const page = second.window
      // The flight left planned when WingLog closed: the app opens on Track (the start page, checked before the
      // question is answered, since Keep it shows Track too), and asks whether to keep it.
      await expect(page.getByRole('tab', { name: 'Track', includeHidden: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await page
        .getByRole('alertdialog', { name: 'Continue this flight?' })
        .getByRole('button', { name: 'Keep it' })
        .click()
      await expect(page.getByRole('tab', { name: 'Track' })).toHaveAttribute('aria-selected', 'true')
      await page.getByRole('tab', { name: 'Home' }).click()
      await expect(page.getByRole('heading', { name: 'Flight now' })).toBeVisible()
      await expect(page.getByText('Planned', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Open Track' }).click()
      await expect(page.getByRole('tab', { name: 'Track' })).toHaveAttribute('aria-selected', 'true')
    } finally {
      await second.cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})
