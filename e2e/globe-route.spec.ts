import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { electronBinary } from './electron-binary'
import { launchApp } from './launch-app'

test('Logbook frames the short hop and uses a direction caption for a route that cannot fit', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-globe-'))
  try {
    execFileSync(
      electronBinary(),
      [
        './node_modules/vitest/vitest.mjs',
        'run',
        '--config',
        'config/vitest.config.ts',
        'src/main/tracking/seed-e2e-completed-flight.test.ts'
      ],
      {
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          WINGLOG_E2E_GLOBE_ROUTES: '1',
          WINGLOG_E2E_SEED_DB_PATH: join(userDataDir, 'winglog.db')
        }
      }
    )
    const { app, window, cleanup } = await launchApp({ userDataDir })
    try {
      await window.emulateMedia({ reducedMotion: 'reduce' })
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1080, 822))
      await window.getByRole('tab', { name: 'Logbook' }).click()
      const globe = window.getByTestId('route-globe')
      const short = window.getByRole('row', { name: /EGLL.*EGCC/ })
      await short.focus()
      await expect(short).toHaveAttribute('data-pinned', 'true')
      await expect(globe).toHaveAttribute('data-destination-only', 'false')
      const long = window.getByRole('row', { name: /GL02/ })
      await long.focus()
      await expect(long).toHaveAttribute('data-pinned', 'true')
      await expect(globe).toHaveAttribute('data-destination-only', 'true')
      const caption = globe.locator('..').getByText('EGLL → WSSS')
      await expect(caption).toBeVisible()
      const totals = window.getByTestId('list-count-card')
      const [captionBox, totalsBox] = await Promise.all([caption.boundingBox(), totals.boundingBox()])
      expect(captionBox!.y).toBeGreaterThanOrEqual(totalsBox!.y + totalsBox!.height + 8)
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1920, 822))
      await expect(globe).toHaveAttribute('data-destination-only', 'false')
      await expect(globe.locator('..').getByText('EGLL → WSSS')).toBeHidden()
    } finally {
      await cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})
