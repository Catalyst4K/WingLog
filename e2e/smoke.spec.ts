import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'

/**
 * Proves the whole harness end to end before any real flow gets built on top of it: the
 * built app launches against a fresh, isolated profile, migrates its own database, and
 * renders a first screen — same thing `.github/workflows/package.yml`'s WINGLOG_SMOKE_TEST
 * already checks for the packaged binary, but through Playwright so later tests can drive
 * real UI interactions the same way.
 */
test('the app launches, migrates its isolated database, and renders a first screen', async () => {
  const { window, cleanup } = await launchApp()
  try {
    await expect(window).toHaveTitle('WingLog')
    // Home is the default landing view (use-app-state.ts's FIRST_PAGE): its totals prove the
    // renderer actually mounted and rendered real content, not just an empty window.
    await expect(window.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
    await expect(window.getByRole('button', { name: /flights/ })).toBeVisible()
  } finally {
    await cleanup()
  }
})
