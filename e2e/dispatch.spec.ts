import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'
import { resizeWindow } from './resize-window'

import { PLAN } from './offline-ofp'

/**
 * Dispatch's "Plan a flight" form mechanics against the real built app, per winglog-
 * backend's docs/plans/test-coverage.md Phase 4. The first test stops short of an actual
 * "Fly": both "Fetch latest OFP" and "Generate…" hit the real SimBrief API/broker service,
 * and there's no local/offline path to a real DispatchOfp at all (confirmed while building
 * this — unlike Track, which flight-replay-harness.md gave a real fixture-based seam, no
 * equivalent exists for SimBrief and building one wasn't in scope for a testing-only pass).
 * So this covers what's real, deterministic, and offline: aircraft selection prefilling
 * the form from Fleet data, and the Advanced options dialog — the parts genuinely
 * main-process/IPC-backed rather than already covered by DispatchView's renderer
 * integration test (which mocks window.winglog entirely). The launched app's own Page is
 * bound to `page`, not `window` — see settings.spec.ts's doc comment for why.
 */
test('selecting a fleet aircraft prefills the plan, and the Advanced dialog opens/closes', async () => {
  const { window: page, cleanup } = await launchApp()
  try {
    // Seed one fleet aircraft with a known current location via the real IPC bridge —
    // Fleet's own CRUD flow is covered separately (fleet-crud.spec.ts); this just needs
    // an aircraft to exist so Dispatch's own prefill logic has something real to read.
    await page.evaluate(() =>
      window.winglog.aircraftCreate({
        registration: 'G-DISP',
        icaoType: 'A320',
        operator: null,
        operatorIata: null,
        operatorIcao: null,
        simbriefAirframeId: null,
        simbriefType: null,
        currentIcao: 'EGLL'
      })
    )

    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await expect(page.getByRole('heading', { name: 'Dispatch' })).toBeVisible()

    // Selecting the aircraft prefills departure from its currentIcao (DispatchView.tsx's
    // handlePlanAircraftChange). Radix's Select ignores a click that lands while its list is
    // still opening, which a loaded CI runner can hit, so the pick is retried until the
    // trigger shows it.
    const trigger = page.getByRole('combobox').first()
    await expect(async () => {
      if ((await page.getByRole('listbox').count()) === 0) await trigger.click()
      await page.getByRole('option', { name: /G-DISP/ }).click({ timeout: 2_000 })
      await expect(trigger).toContainText('G-DISP', { timeout: 1_000 })
    }).toPass({ timeout: 15_000 })
    // The weather card follows the departure, so it names it. The launcher points the METAR lookup at a closed port (no test reaches
    // aviationweather.gov), so the card says there is no METAR for it; this used to wait for the real report to put "EGLL" on screen.
    await expect(page.getByText('No current METAR for EGLL.')).toBeVisible({ timeout: 10_000 })

    // Advanced dialog opens and closes without touching anything network-dependent.
    await page.getByRole('button', { name: /Advanced/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
  } finally {
    await cleanup()
  }
})

// desk-test-2026-12-07.md step 2 (the WingLog plans). SimBrief's answer is stubbed at the IPC handler; Fly and the flight it makes are real.
test('Discard plan is offered until the plan is flown, and not after', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    const aircraft = await page.evaluate(() =>
      window.winglog.aircraftCreate({ registration: 'G-DISP', icaoType: 'A320', currentIcao: 'EGLL' })
    )
    await app.evaluate(
      ({ ipcMain }, ofp) => {
        ipcMain.removeHandler('dispatch:fetch-ofp')
        ipcMain.handle('dispatch:fetch-ofp', () => ofp)
      },
      { ...PLAN, matchedAircraftId: aircraft.id }
    )
    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await page.getByRole('button', { name: 'Fetch latest OFP' }).click()
    await expect(page.getByRole('heading', { name: 'BAW32 · EGLL → EDDF' })).toBeVisible()
    const discard = page.getByRole('button', { name: 'Discard plan' })
    await expect(discard).toBeVisible()

    await page.getByRole('button', { name: 'Fly', exact: true }).click()
    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await expect(page.getByText('Flying', { exact: true })).toBeVisible()
    await expect(discard).toHaveCount(0)
  } finally {
    await cleanup()
  }
})

// desk-test-2026-12-07.md step 4: during a flight, Dispatch keeps the flight's plan whatever is tried over it.
test('a failed fetch, a failed Generate and a discarded new plan all leave the flight’s plan on Dispatch', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    const aircraft = await page.evaluate(() =>
      window.winglog.aircraftCreate({ registration: 'G-DISP', icaoType: 'A320', currentIcao: 'EGLL' })
    )
    // What the next fetch gets: a plan, or (null) a failure.
    const nextFetch = (answer: typeof PLAN | null): Promise<void> =>
      app.evaluate(({ ipcMain }, ofp) => {
        ipcMain.removeHandler('dispatch:fetch-ofp')
        ipcMain.handle('dispatch:fetch-ofp', () => {
          if (ofp === null) throw new Error('SimBrief could not be reached')
          return ofp
        })
      }, answer)
    const plan = { ...PLAN, matchedAircraftId: aircraft.id }
    const fetch = page.getByRole('button', { name: 'Fetch latest OFP' })
    const flights = page.getByRole('heading', { name: 'BAW32 · EGLL → EDDF' })
    const flying = page.getByText('Flying', { exact: true })

    await nextFetch(plan)
    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await fetch.click()
    await page.getByRole('button', { name: 'Fly', exact: true }).click()
    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await expect(flying).toBeVisible()

    await nextFetch(null)
    await fetch.click()
    await expect(page.getByText(/SimBrief could not be reached/)).toBeVisible()
    await expect(flights).toBeVisible()
    await expect(flying).toBeVisible()

    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('dispatch:generate-ofp')
      ipcMain.handle('dispatch:generate-ofp', () => {
        throw new Error('SimBrief made no plan')
      })
    })
    // Radix's Select ignores a click that lands while its list is still opening, so the pick is retried (as in the first test).
    const trigger = page.getByRole('combobox').first()
    await expect(async () => {
      if ((await page.getByRole('listbox').count()) === 0) await trigger.click()
      await page.getByRole('option', { name: /G-DISP/ }).click({ timeout: 2_000 })
      await expect(trigger).toContainText('G-DISP', { timeout: 1_000 })
    }).toPass({ timeout: 15_000 })
    const destination = page.locator('label', { hasText: 'Destination' }).locator('..')
    await destination.getByRole('textbox').fill('EDDF')
    await page.getByRole('button', { name: 'Generate…' }).click()
    await expect(page.getByText(/SimBrief made no plan/)).toBeVisible()
    await expect(flights).toBeVisible()
    await expect(flying).toBeVisible()

    await nextFetch({ ...plan, ofpId: 'e2e-next', arrIcao: 'LFPG' })
    await fetch.click()
    await expect(page.getByRole('heading', { name: 'BAW32 · EGLL → LFPG' })).toBeVisible()
    await page.getByRole('button', { name: 'Discard plan' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard plan' }).click()
    await expect(flights).toBeVisible()
    await expect(flying).toBeVisible()
  } finally {
    await cleanup()
  }
})

test('the plan’s Fleet aircraft box sits just above Discard plan and Fly, wide or narrow', async () => {
  const { app, window: page, cleanup } = await launchApp()
  try {
    const aircraft = await page.evaluate(() =>
      window.winglog.aircraftCreate({ registration: 'G-DISP', icaoType: 'A320', currentIcao: 'EGLL' })
    )
    await app.evaluate(
      ({ ipcMain }, ofp) => {
        ipcMain.removeHandler('dispatch:fetch-ofp')
        ipcMain.handle('dispatch:fetch-ofp', () => ofp)
      },
      { ...PLAN, matchedAircraftId: aircraft.id }
    )
    await page.getByRole('tab', { name: 'Dispatch' }).click()
    await page.getByRole('button', { name: 'Fetch latest OFP' }).click()
    const actions = page.getByTestId('ofp-actions')
    await expect(actions).toBeVisible()
    // The plan card's own aircraft box, not the plan form's.
    const picker = page.locator('[data-slot="card"]', { has: actions }).getByRole('combobox')

    for (const width of [1400, 1000, 600]) {
      await resizeWindow(app, width, 900)
      const box = await picker.boundingBox()
      const row = await actions.boundingBox()
      expect(box && row, `both drawn at ${width} px`).toBeTruthy()
      const gapPx = row!.y - (box!.y + box!.height)
      expect(gapPx, `gap at ${width} px`).toBeGreaterThan(0)
      expect(gapPx, `gap at ${width} px`).toBeLessThan(32)
    }
  } finally {
    await cleanup()
  }
})
