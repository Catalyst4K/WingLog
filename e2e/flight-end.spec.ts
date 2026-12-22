import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'
import { PLAN } from './offline-ofp'

/**
 * A dispatched flight that finishes by itself at engine shutdown, through the built app (v2-polish step 1). The window learns the flight
 * has ended from the shutdown track point, which was not recorded when it came under a second after the point before: Track then kept the
 * route and procedures, and Dispatch kept the flight with Fly disabled. The replay plays an EGLL to EGCC flight far faster than real
 * time, so every point comes well under a second after the last.
 */
test('a flight that finishes itself leaves Track and Dispatch clear, ready for the next plan', async () => {
  test.setTimeout(120_000)
  const {
    app,
    window: page,
    cleanup
  } = await launchApp({
    env: {
      WINGLOG_E2E_FIXTURE: join(process.cwd(), 'src/main/tracking/__fixtures__/short-hop-egll-egcc.ndjson'),
      WINGLOG_E2E_REPLAY_MODE: 'paced',
      WINGLOG_E2E_REPLAY_SPEED: '200',
      WINGLOG_E2E_REPLAY_HOLD: '1'
    }
  })
  try {
    const aircraft = await page.evaluate(async () => {
      // Started by the button below, which is what releases the held replay.
      await window.winglog.settingsSetTracking({ autoStart: false, autoFinish: true })
      return window.winglog.aircraftCreate({ registration: 'G-DISP', icaoType: 'A320', currentIcao: 'EGLL' })
    })
    await app.evaluate(
      ({ ipcMain }, ofp) => {
        ipcMain.removeHandler('dispatch:fetch-ofp')
        ipcMain.handle('dispatch:fetch-ofp', () => ofp)
      },
      { ...PLAN, matchedAircraftId: aircraft.id }
    )
    const planHeading = page.getByRole('heading', { name: 'BAW32 · EGLL → EDDF' })
    const fly = page.getByRole('button', { name: 'Fly', exact: true })

    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await page.getByRole('button', { name: 'Fetch latest OFP' }).click()
    await fly.click()
    await page.getByRole('tab', { name: 'Track' }).click()
    await page.getByRole('button', { name: 'Start tracking' }).click()
    await expect(page.getByTestId('phase-lights')).toBeVisible()

    // The capture runs to engine shutdown, with no button pressed.
    const ended = page.getByRole('alertdialog', { name: 'Flight ended' })
    await expect(ended).toBeVisible({ timeout: 90_000 })
    await ended.getByRole('button', { name: 'OK' }).click()
    await expect(ended).toBeHidden()
    await expect(page.getByTestId('phase-lights')).toBeHidden()
    await expect(page.getByRole('button', { name: 'Change procedures' })).toHaveCount(0)

    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await expect(planHeading).toHaveCount(0)
    await expect(page.getByText('Flying', { exact: true })).toHaveCount(0)
    // The next plan can be flown without reloading anything.
    await page.getByRole('button', { name: 'Fetch latest OFP' }).click()
    await expect(planHeading).toBeVisible()
    await expect(fly).toBeEnabled()

    const statuses = await page.evaluate(async () => (await window.winglog.flightList()).map((f) => f.status))
    expect(statuses).toEqual(['completed'])
  } finally {
    await cleanup()
  }
})
