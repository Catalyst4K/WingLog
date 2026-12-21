import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'

/**
 * The approach phase through a real launched app (winglog-backend's docs/plans/approach-phase.md): flight 445's last 27 minutes (VHHH to ZJSY,
 * scrubbed, `approach-go-around-zjsy.ndjson`) replayed at 200x as a free flight picked up in the descent. The old machine stayed in Descent
 * through its go-around. Now the track records Approach, and the Logbook flight page shows the go-around in its summary strip.
 * (The exact Approach, Climb, Approach, Landing order is proved by src/main/tracking/approach-replay.test.ts, tick by tick.)
 *
 * Paced at 200x and held at the first tick until "Start tracking", as free-flight.spec.ts does, for the same reasons.
 */
test('a go-around from the approach is tracked as Approach and shown on the Logbook flight', async () => {
  const fixturePath = join(process.cwd(), 'src/main/tracking/__fixtures__/approach-go-around-zjsy.ndjson')
  const { window, cleanup } = await launchApp({
    env: {
      WINGLOG_E2E_FIXTURE: fixturePath,
      WINGLOG_E2E_REPLAY_MODE: 'paced',
      WINGLOG_E2E_REPLAY_SPEED: '200',
      WINGLOG_E2E_REPLAY_HOLD: '1'
    }
  })
  try {
    await window.getByRole('tab', { name: 'Track' }).click()
    await expect(window.getByRole('heading', { name: 'Track' })).toBeVisible()
    await window.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const api = (
            globalThis as unknown as { winglog: { onSimTelemetry: (l: () => void) => () => void } }
          ).winglog
          const off = api.onSimTelemetry(() => {
            off()
            resolve()
          })
        })
    )
    await window.getByRole('button', { name: 'Free flight' }).click()
    await expect(window.getByText('Start a free flight')).toBeVisible()
    await window.getByRole('button', { name: 'Start tracking' }).click()
    await expect(window.getByTestId('phase-lights')).toBeVisible()

    // Wait for the replayed flight to touch down.
    await window.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const api = (
            globalThis as unknown as {
              winglog: { onSimTelemetry: (l: (t: { onGround: boolean }) => void) => () => void }
            }
          ).winglog
          let airborne = false
          const off = api.onSimTelemetry((t) => {
            if (!t.onGround) airborne = true
            else if (airborne) {
              off()
              resolve()
            }
          })
        })
    )

    // The track has an Approach point. (At 200x a point is recorded about once in 200 s of flight, so the short Climb between the two approaches
    // can fall between two points: the go-around itself is proved below, on the flight row, which the phase machine writes on every tick.)
    const phases = await window.evaluate(async () => {
      const api = (
        globalThis as unknown as {
          winglog: {
            trackingGetActive: () => Promise<{ flightId: number } | null>
            trackPointList: (id: number) => Promise<{ phase: string }[]>
          }
        }
      ).winglog
      const active = await api.trackingGetActive()
      const points = active ? await api.trackPointList(active.flightId) : []
      return points.map((p) => p.phase).filter((phase, i, all) => phase !== all[i - 1])
    })
    expect(phases).toContain('approach')

    await window
      .getByRole('region', { name: 'Flight in progress' })
      .getByRole('button', { name: 'More' })
      .click()
    await window.getByRole('button', { name: 'Finish & save' }).click()
    const confirmDialog = window.getByRole('alertdialog')
    await confirmDialog.getByRole('button', { name: 'Finish & save' }).click()
    await expect(confirmDialog).toBeHidden()

    await window.getByRole('tab', { name: 'Logbook' }).click()
    await window.getByRole('row', { name: /ZJSY/ }).first().click()
    const cell = window.getByText('Go-arounds', { exact: true }).locator('..')
    await expect(cell).toBeVisible()
    await expect(cell.getByText('1', { exact: true })).toBeVisible()
    await expect(cell.getByRole('listitem')).toHaveCount(1)
    await expect(cell.getByRole('listitem')).toContainText('From the approach · ZJSY')
  } finally {
    await cleanup()
  }
})
