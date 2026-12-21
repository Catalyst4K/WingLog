import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'
import { mkdirSync } from 'node:fs'

for (const [locale, label, language, settings, track, dispatch, advanced, payload] of [
  [
    'pt-BR',
    'Português (Brasil)',
    'Idioma do aplicativo',
    'Configurações',
    'Monitorar',
    'Planejar',
    'Avançado',
    'Carga útil'
  ],
  [
    'nl-BE',
    'Nederlands (België)',
    'App-taal',
    'Instellingen',
    'Volgen',
    'Planning',
    'Geavanceerd',
    'Belading'
  ],
  [
    'nl-NL',
    'Nederlands (Nederland)',
    'App-taal',
    'Instellingen',
    'Volgen',
    'Planning',
    'Geavanceerd',
    'Belading'
  ],
  ['ja', '日本語', 'アプリの言語', '設定', '飛行記録', '運航計画', '詳細設定', '搭載量'],
  ['ko', '한국어', '앱 언어', '설정', '비행 기록', '운항 계획', '고급', '탑재량'],
  ['zh-HK', '繁體中文（香港）', '應用程式語言', '設定', '追蹤', '簽派', '進階選項', '載重'],
  [
    'uk',
    'Українська',
    'Мова програми',
    'Налаштування',
    'Відстеження',
    'Планування',
    'Додатково',
    'Завантаження літака'
  ]
] as const) {
  test(`language and layout: ${locale}`, async () => {
    const userDataDir = test.info().outputPath('profile')
    mkdirSync(userDataDir, { recursive: true })
    const first = await launchApp({ userDataDir })
    try {
      await expect(first.window.locator('html')).toHaveAttribute('lang', 'en')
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
      await page.getByRole('tab', { name: dispatch, exact: true }).click()
      await page.getByRole('button', { name: advanced, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('tab', { name: payload, exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await resize(360)
      await expect.poll(() => dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await resize(1200)
      await page.getByRole('tab', { name: track, exact: true }).click()
      const expectHeaderFits = async (): Promise<void> => {
        await expect
          .poll(() =>
            page.locator('header:has([role=tablist])').evaluate((el) => {
              const bounds = el.getBoundingClientRect()
              const buttons = Array.from(el.querySelectorAll('button'))
              const rects = buttons.map((button) => button.getBoundingClientRect())
              return (
                el.scrollWidth <= el.clientWidth &&
                rects.every(
                  (rect, i) =>
                    rect.top >= bounds.top &&
                    rect.bottom <= bounds.bottom &&
                    rect.right <= bounds.right &&
                    rect.left >= bounds.left &&
                    buttons[i]!.scrollWidth <= buttons[i]!.clientWidth &&
                    rects
                      .slice(i + 1)
                      .every(
                        (other) =>
                          rect.right <= other.left ||
                          rect.left >= other.right ||
                          rect.bottom <= other.top ||
                          rect.top >= other.bottom
                      )
                )
              )
            })
          )
          .toBe(true)
      }
      for (const width of [1100, 800, 768, 360]) {
        await resize(width)
        await expectHeaderFits()
      }
      // With no add-ons More would hold Settings alone, so Settings stays a tab (glass round 4, decision 2).
      await page.getByRole('tab', { name: settings, exact: true }).click()
      await expect(page.getByRole('combobox', { name: language, exact: true })).toBeAttached()
      await expectHeaderFits()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
    } finally {
      await cleanup()
    }
  })
}
