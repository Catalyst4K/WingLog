import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'

/**
 * The first-launch setup end to end (winglog-backend's docs/plans/first-launch-setup.md):
 * shown to a fresh profile, choices saved through the real IPC, gone after a restart, and
 * back from Settings → About.
 */
test('a new install gets the setup once, its choices stick, and About reopens it', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-setup-'))
  try {
    const first = await launchApp({ userDataDir, keepSetup: true })
    try {
      const page = first.window
      const dialog = page.getByRole('dialog', { name: 'Welcome to WingLog' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText(/For flight simulation use only/)).toBeVisible()
      await page.getByRole('button', { name: 'Get started' }).click()

      // A sim PC is asked which computer it is, with itself already chosen.
      await expect(page.getByRole('radio', { name: 'This PC runs the sim' })).toBeChecked()
      await page.getByRole('button', { name: 'Next' }).click()

      await page.getByRole('textbox', { name: 'SimBrief username' }).fill('e2e-setup-pilot')
      await page.getByRole('button', { name: 'Save' }).click()
      await expect(page.getByText('Saved.')).toBeVisible()
      for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Next' }).click()
      await page.getByRole('button', { name: 'Finish' }).click()
      await expect(page.getByRole('dialog')).toBeHidden()
      expect(await page.evaluate(() => window.winglog.settingsGetSimbriefUsername())).toBe('e2e-setup-pilot')
    } finally {
      await first.cleanup()
    }

    const second = await launchApp({ userDataDir, keepSetup: true })
    try {
      const page = second.window
      await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('dialog')).toBeHidden()
      await page.getByRole('tab', { name: 'Settings' }).click()
      await page.getByRole('tab', { name: 'About' }).click()
      await page.getByRole('button', { name: 'Run setup again' }).click()
      await expect(page.getByRole('dialog', { name: 'Welcome to WingLog' })).toBeVisible()
    } finally {
      await second.cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})

/**
 * The launch path no longer copies a pre-rename `Flightdeck` userData folder (removed in v2,
 * winglog-backend's docs/plans/done/winglog-name-everywhere.md, D2). The leftover database here is
 * not SQLite at all: the old copy opened it before the window, so this launch would fail with
 * it still in place. Now the app starts as a new install and leaves the folder as it was.
 */
test('a leftover Flightdeck folder beside userData is left alone at launch', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'winglog-e2e-legacy-'))
  try {
    const legacyDir = join(parent, 'Flightdeck')
    mkdirSync(legacyDir)
    writeFileSync(join(legacyDir, 'flightdeck.db'), 'not a database')
    writeFileSync(join(legacyDir, 'cloud-session.enc'), 'encrypted-bytes')
    const userDataDir = join(parent, 'WingLog')
    mkdirSync(userDataDir)

    const app = await launchApp({ userDataDir, keepSetup: true })
    try {
      await expect(app.window.getByRole('dialog', { name: 'Welcome to WingLog' })).toBeVisible()
    } finally {
      await app.cleanup()
    }

    expect(readdirSync(userDataDir)).not.toContain('cloud-session.enc')
    expect(readdirSync(legacyDir).sort()).toEqual(['cloud-session.enc', 'flightdeck.db'])
    expect(readFileSync(join(legacyDir, 'flightdeck.db'), 'utf8')).toBe('not a database')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})
