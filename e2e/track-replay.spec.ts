import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'

/**
 * Proves Phase 3's main/index.ts injection seam (winglog-backend's docs/plans/
 * flight-replay-harness.md) works through a real launched app, not just at the module
 * level (src/main/tracking/flight-replay.test.ts covers that) — closing test-coverage.md
 * Phase 4's open question about whether SimConnectService is swappable for a fixture
 * connector in an e2e context. WINGLOG_E2E_FIXTURE, read once at startup, swaps in
 * ReplaySimConnectService. Verify the replay marker through the renderer's IPC bridge.
 * The user-facing tooltip only reports the connection state.
 *
 * Deliberately doesn't drive a planned flight into Track's live map: that needs seeding a
 * dispatched flight into the isolated per-test DB without a real SimBrief call, which is
 * still an open step (not solved here) — this test's scope is the seam itself.
 */
test('the SimConnect replay seam reaches the renderer through a real app launch', async () => {
  const fixturePath = join(process.cwd(), 'src/main/tracking/__fixtures__/short-hop-egll-egcc.ndjson')

  const { window: page, cleanup } = await launchApp({
    env: {
      WINGLOG_E2E_FIXTURE: fixturePath,
      WINGLOG_E2E_REPLAY_MODE: 'paced',
      WINGLOG_E2E_REPLAY_SPEED: '200'
    }
  })
  try {
    const badge = page.locator('header span[title]', { hasText: 'Sim:' })
    await expect
      .poll(() => page.evaluate(() => window.winglog.getSimConnectionStatus()), { timeout: 15_000 })
      .toMatchObject({ state: 'connected', simConnectVersion: 'replay' })
    await expect(badge).toHaveAttribute('title', 'Sim connected')
  } finally {
    await cleanup()
  }
})
