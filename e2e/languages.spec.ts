import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'
import { mkdirSync } from 'node:fs'

for (const [locale, label, language, settings, track] of [
  ['pt-BR', 'Português (Brasil)', 'Idioma do aplicativo', 'Configurações', 'Monitorar'],
  ['nl-BE', 'Nederlands (België)', 'App-taal', 'Instellingen', 'Volgen'],
  ['nl-NL', 'Nederlands (Nederland)', 'App-taal', 'Instellingen', 'Volgen'],
  ['ja', '日本語', 'アプリの言語', '設定', '飛行記録'],
  ['ko', '한국어', '앱 언어', '설정', '비행 기록'],
  ['zh-HK', '繁體中文（香港）', '應用程式語言', '設定', '追蹤'],
  ['uk', 'Українська', 'Мова програми', 'Налаштування', 'Відстеження']
] as const) {
  test(`language and layout: ${locale}`, async () => {
    const userDataDir = test.info().outputPath('profile')
    mkdirSync(userDataDir, { recursive: true })
    const first = await launchApp({ userDataDir })
    try {
      await first.window.getByRole('tab', { name: 'Settings', exact: true }).click()
      await first.window.getByRole('combobox', { name: 'App language', exact: true }).click()
      await first.window.getByRole('option', { name: label, exact: true }).click()
      await expect(first.window.getByRole('tab', { name: settings, exact: true })).toBeVisible()
    } finally {
      await first.cleanup()
    }

    const { app, window: page, cleanup } = await launchApp({ userDataDir, keepSetup: true })
    try {
      const resize = async (width: number): Promise<void> => {
        await app.evaluate(
          ({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 810),
          width
        )
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      }
      await resize(1200)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await page.getByRole('tab', { name: settings, exact: true }).click()
      await expect(page.getByRole('combobox', { name: language, exact: true })).toContainText(label)
      await page.getByRole('tab', { name: track, exact: true }).click()
      for (const width of [1100, 800, 768, 360]) {
        await resize(width)
        const header = page.locator('header')
        await expect
          .poll(() =>
            header.evaluate((el) => {
              const bounds = el.getBoundingClientRect()
              return (
                el.scrollWidth <= el.clientWidth &&
                Array.from(el.querySelectorAll('button')).every((button) => {
                  const rect = button.getBoundingClientRect()
                  return (
                    rect.bottom <= bounds.bottom && rect.right <= bounds.right && rect.left >= bounds.left
                  )
                })
              )
            })
          )
          .toBe(true)
      }
      await page.locator('header button[aria-haspopup="dialog"]').click()
      await page.getByRole('button', { name: settings, exact: true }).click()
      await expect(page.getByRole('combobox', { name: language, exact: true })).toBeAttached()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
    } finally {
      await cleanup()
    }
  })
}
