import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { launchApp } from './launch-app'
import { electronBinary } from './electron-binary'

/**
 * No column heading of a list prints over another or runs out of its column, in any language (DevVault Projects/WingLog/plans/glass-round-5-polish.md,
 * step 5). The tables are fixed layouts, so a long word runs into the next column rather than pushing it along.
 */
const LOCALES = [
  'en',
  'de',
  'es',
  'fr',
  'it',
  'ja',
  'ko',
  'nl-BE',
  'nl-NL',
  'pt-BR',
  'ru',
  'uk',
  'zh-CN',
  'zh-HK',
  'zh-TW'
] as const
const WIDTHS = [960, 1080, 1280, 1600]

/** The headings' own text, wherever it runs, as rectangles; returns the pairs that share space. */
async function overlaps(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).evaluateAll((cells) => {
    const headings = cells.flatMap((cell) => {
      const range = document.createRange()
      range.selectNodeContents(cell)
      const rect = range.getBoundingClientRect()
      return rect.width > 1 ? [{ text: cell.textContent ?? '', rect }] : []
    })
    return headings.flatMap((a, i) =>
      headings.slice(i + 1).flatMap((b) => {
        const across = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left)
        const down = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top)
        return across > 0.5 && down > 0.5 ? [`${a.text} / ${b.text} by ${Math.round(across)}`] : []
      })
    )
  })
}

/** The headings whose text runs past their own cell, which in the last column is cut off by the panel's edge. */
async function spilling(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).evaluateAll((cells) =>
    cells.flatMap((cell) => {
      const range = document.createRange()
      range.selectNodeContents(cell)
      const text = range.getBoundingClientRect()
      if (text.width <= 1) return []
      const box = cell.getBoundingClientRect()
      const past = Math.max(text.right - box.right, box.left - text.left)
      return past > 0.5 ? [`${cell.textContent ?? ''} runs ${Math.round(past)} past its column`] : []
    })
  )
}

test('no list heading overlaps another or is cut off, in any language or width', async () => {
  test.setTimeout(600_000)
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-headings-'))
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
          WINGLOG_E2E_SEED_DB_PATH: join(userDataDir, 'winglog.db')
        },
        stdio: 'inherit'
      }
    )
    const { app, window: page, cleanup } = await launchApp({ userDataDir })
    try {
      await page.evaluate(async () => {
        const [aircraft] = await window.winglog.aircraftList()
        await window.winglog.scheduleSave({
          aircraftId: aircraft!.id,
          depIcao: 'EGLL',
          arrIcao: 'EGCC',
          flightNumber: '1234',
          scheduledOutUtc: '2031-04-05T07:30:00.000Z'
        })
      })
      const found: string[] = []
      let sortedChecks = 0
      for (const locale of LOCALES) {
        await page.evaluate((language) => window.winglog.settingsSetAppLanguage(language), locale)
        await page.reload()
        for (const width of WIDTHS) {
          await app.evaluate(
            ({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 773),
            width
          )
          await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
          const at = async (list: string, selector: string) => {
            await expect(page.locator(selector).first()).toBeAttached()
            const faults = [...(await overlaps(page, selector)), ...(await spilling(page, selector))]
            for (const fault of faults) found.push(`${locale} ${width} ${list}: ${fault}`)
          }
          /** Sorting by a column adds an arrow to its heading, so each one is checked while it has it. */
          const sorted = async (list: string, selector: string) => {
            await at(list, selector)
            const headings = page.locator(selector)
            for (let i = 0; i < (await headings.count()); i++) {
              const box = await headings.nth(i).boundingBox()
              if (!box || box.width <= 1 || !(await headings.nth(i).textContent())) continue
              await headings.nth(i).click()
              if (await headings.nth(i).getAttribute('aria-sort')) sortedChecks++
              await at(`${list}, sorted by column ${i + 1}`, selector)
            }
          }
          const open = async (tab: string) => page.locator(`[id$="-trigger-${tab}"]`).click()
          await open('fleet')
          await sorted('Fleet', 'thead th')
          await open('schedule')
          await sorted('Schedule', '[data-testid="schedule-headings"] > span')
          await open('logbook')
          await open('flights')
          await sorted('Flights', 'thead th')
          await open('landings')
          await sorted('Landings', 'thead th')
        }
      }
      expect(found).toEqual([])
      // The sorted checks really had an arrow to measure.
      expect(sortedChecks).toBeGreaterThan(LOCALES.length * WIDTHS.length)
    } finally {
      await cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})
