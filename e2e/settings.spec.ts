import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'

/**
 * Settings' real-persistence flows against the real built app, per winglog-backend's
 * docs/plans/test-coverage.md Phase 4. Deliberately avoids anything that opens a real OS
 * dialog or external browser window (Import/Export, "Log in with Navigraph", GSX's
 * "Browse…") or hits the network (SimBrief login) — those aren't drivable headlessly and
 * are covered at the unit/renderer layer instead. Cloud sync isn't built with
 * WINGLOG_CLOUD_SYNC=1 here, so that card doesn't render at all (public-release-v1.md's
 * build-time flag) — nothing to test against in this build.
 *
 * Unit/theme toggles don't change any visible text (only which button's `variant` is
 * active), so persistence is checked the same way the app itself would notice it: reading
 * straight back through the real `window.winglog` IPC bridge via `evaluate`, not by
 * asserting on Tailwind classes. The launched app's own Page is bound to `page`, not
 * `window` — `page.evaluate(() => window...)` runs inside the browser, where `window` is
 * the real DOM global; naming the outer variable `window` too would only shadow it for
 * TypeScript (Playwright still runs the callback in the browser at runtime either way).
 */
test('changes units, theme, SimBrief username, and GSX settings, all persisted', async () => {
  const { window: page, cleanup } = await launchApp()
  try {
    await page.getByRole('tab', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()

    // Units — Weights defaults to lb (App.tsx's initial state)
    expect(await page.evaluate(() => window.winglog.settingsGetWeightUnit())).toBe('lb')
    await page.getByRole('button', { name: 'kg', exact: true }).click()
    expect(await page.evaluate(() => window.winglog.settingsGetWeightUnit())).toBe('kg')

    // Theme
    await page.getByRole('button', { name: 'Dark', exact: true }).click()
    expect(await page.evaluate(() => window.winglog.settingsGetTheme())).toBe('dark')
    await expect(page.locator('html')).toHaveClass(/dark/)

    // SimBrief username, 3rd-party tab
    await page.getByRole('tab', { name: 'SimBrief and Navigraph' }).click()
    await page.getByPlaceholder('Navigraph Alias').fill('e2e-test-pilot')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('SimBrief username saved.')).toBeVisible()
    expect(await page.evaluate(() => window.winglog.settingsGetSimbriefUsername())).toBe('e2e-test-pilot')

    // GSX — the auto-enable-on-first-launch check (first-launch-check.ts) may already have
    // flipped this on if this machine's real APPDATA\Virtuali\GSX\Receipts exists, so assert
    // the toggle flips state rather than assuming a fixed starting value. Scoped to this
    // card specifically — the separate GSX Remote Control card (plan/gsx-remote-control)
    // has its own, differently-purposed "Off"/"On" toggle with the same button text.
    await page.getByRole('tab', { name: 'GSX', exact: true }).click()
    const gsxCard = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByText('GSX ground services', { exact: true }) })
    const initiallyEnabled = (await page.evaluate(() => window.winglog.settingsGetGsx())).enabled
    const gsxSwitch = gsxCard.getByRole('switch')
    await gsxSwitch.click()
    await expect(gsxSwitch).toHaveAttribute('aria-checked', String(!initiallyEnabled))
    expect((await page.evaluate(() => window.winglog.settingsGetGsx())).enabled).toBe(!initiallyEnabled)
  } finally {
    await cleanup()
  }
})

test('automatic tracking start and finish can each be switched off, and stay off after a restart', async () => {
  // Settings → Tracking (winglog-backend's docs/plans/tracking-auto-toggles.md).
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-tracking-'))
  try {
    const first = await launchApp({ userDataDir })
    try {
      await first.window.getByRole('tab', { name: 'Settings' }).click()
      const finishRow = first.window.getByRole('switch', { name: 'Finish flights automatically' })
      await expect(finishRow).toHaveAttribute('aria-checked', 'true')
      await finishRow.click()
      await expect(finishRow).toHaveAttribute('aria-checked', 'false')
    } finally {
      await first.cleanup()
    }

    const second = await launchApp({ userDataDir })
    try {
      expect(await second.window.evaluate(() => window.winglog.settingsGetTracking())).toEqual({
        autoStart: true,
        autoFinish: false
      })
      await second.window.getByRole('tab', { name: 'Settings' }).click()
      const finishRow = second.window.getByRole('switch', { name: 'Finish flights automatically' })
      await expect(finishRow).toHaveAttribute('aria-checked', 'false')
    } finally {
      await second.cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})

test('the Background setting defaults to Time of day, saves, and stays Plain after a restart', async () => {
  // Settings › General › Appearance (glass-shell.md step 2, in DevVault).
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-background-'))
  try {
    const first = await launchApp({ userDataDir })
    try {
      expect(await first.window.evaluate(() => window.winglog.settingsGetBackground())).toBe('timeOfDay')
      await first.window.getByRole('tab', { name: 'Settings' }).click()
      const row = first.window.getByRole('group', { name: 'Background' })
      await expect(row.getByRole('button', { name: 'Time of day', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await row.getByRole('button', { name: 'Plain', exact: true }).click()
      await expect(row.getByRole('button', { name: 'Plain', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      expect(await first.window.evaluate(() => window.winglog.settingsGetBackground())).toBe('plain')
    } finally {
      await first.cleanup()
    }

    const second = await launchApp({ userDataDir })
    try {
      expect(await second.window.evaluate(() => window.winglog.settingsGetBackground())).toBe('plain')
      await second.window.getByRole('tab', { name: 'Settings' }).click()
      const row = second.window.getByRole('group', { name: 'Background' })
      await expect(row.getByRole('button', { name: 'Plain', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
    } finally {
      await second.cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})

test('Map language offers regional scripts and remembers the App language option', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-map-language-'))
  try {
    const first = await launchApp({ userDataDir })
    try {
      await first.window.getByRole('tab', { name: 'Settings' }).click()
      const picker = first.window.getByRole('combobox', { name: 'Map language' })
      await picker.click()
      await first.window.getByRole('option', { name: '繁體中文', exact: true }).click()
      await expect
        .poll(() => first.window.evaluate(() => window.winglog.settingsGetMapLanguage()))
        .toBe('zh-Hant')
      await picker.click()
      await first.window.getByRole('option', { name: 'App language', exact: true }).click()
      await expect
        .poll(() => first.window.evaluate(() => window.winglog.settingsGetMapLanguage()))
        .toBe('app')
    } finally {
      await first.cleanup()
    }

    const second = await launchApp({ userDataDir })
    try {
      await second.window.getByRole('tab', { name: 'Settings' }).click()
      await expect(second.window.getByRole('combobox', { name: 'Map language' })).toHaveText('App language')
    } finally {
      await second.cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})
