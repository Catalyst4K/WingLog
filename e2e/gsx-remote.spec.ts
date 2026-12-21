import { test, expect } from '@playwright/test'
import { launchApp } from './launch-app'
import {
  FakeGsxRemoteServer,
  GATE_SEARCH_FILTERED_73,
  GATE_SEARCH_MENU,
  PUSHBACK_DIRECTION_MENU,
  VHHH_BOOT_SNAPSHOT
} from './gsx-remote-server'

/**
 * Drives `GsxRemoteService`'s real WebSocket client through a real launched app, per
 * `gsx-remote-control.md`'s own "still open" list — this was unit/renderer-tested only
 * (mocking `WebSocketCtor`/`window.winglog`) until now. `FakeGsxRemoteServer` stands in for
 * GSX Pro's real Remote Client server — same "real protocol, fake transport" shape
 * `track-replay.spec.ts` already uses for SimConnect via `ReplaySimConnectService`, applied
 * to GSX's own WebSocket instead. All payloads are real captures from winglog-backend's
 * docs/gsx-notes.md, not invented shapes.
 */
test.describe('GSX Remote Control', () => {
  test('connecting in Settings drives the real GSX tab end to end', async () => {
    const server = await FakeGsxRemoteServer.start()
    const { window: page, cleanup } = await launchApp()
    try {
      await page.getByRole('tab', { name: 'Settings' }).click()
      await page.getByRole('tab', { name: 'GSX' }).click()

      // Scoped to this card specifically — the file-based GSX ground-services card above it
      // has its own, differently-purposed "Off"/"On" toggle with the same button text.
      const gsxRemoteCard = page.locator('[data-slot="card"]').filter({ hasText: 'GSX Remote Control' })
      await gsxRemoteCard.getByLabel('Host').fill('127.0.0.1')
      const portInput = gsxRemoteCard.getByLabel('Port')
      await portInput.fill(String(server.port))
      await portInput.blur()
      await gsxRemoteCard.getByRole('switch').click()

      await server.waitForConnection()
      await expect(gsxRemoteCard.getByText('Connected', { exact: true })).toBeVisible()
      server.sendSnapshot(VHHH_BOOT_SNAPSHOT)

      await page.getByRole('tab', { name: 'Ground services' }).click()
      await expect(page.getByRole('heading', { name: 'Ground services' })).toBeVisible()

      // Gate header (state.airport/parking/gateProperties, combined by GsxRemoteService).
      await expect(page.getByText('Gate N6')).toBeVisible()
      await expect(page.getByText('VHHH · Hong Kong Intl · (N) T1 North')).toBeVisible()
      await expect(page.getByText('jetway')).toBeVisible()

      // A primary service (always visible) with structured fuel/billing detail, formatted.
      await expect(page.getByText('Refuel')).toBeVisible()
      await expect(page.getByText('15,357 / 81,488 kg')).toBeVisible()
      await expect(page.getByText(/24,272/)).toBeVisible()

      // A secondary, idle service (GPU) stays folded behind "show more" until active.
      await expect(page.getByText('GPU')).not.toBeVisible()
      await page.getByText('Show 1 more service').click()
      await expect(page.getByText('GPU')).toBeVisible()

      // The command bar — real command.run verb, confirmed by reading GSX's own shipped
      // menu.js source (not guessed), including Restart Couatl's tap-to-arm/tap-to-confirm.
      await expect(page.getByText('Customize Airport')).toBeVisible()
      await page.getByText('Customize Aircraft').click()
      await expect
        .poll(() => server.receivedCommands.at(-1))
        .toEqual({ verb: 'command.run', args: { command: 'CUSTOMIZE_AIRPLANE' } })

      await page.getByText('Restart Couatl').click()
      await expect(page.getByText('Confirm restart?')).toBeVisible()
      expect(
        server.receivedCommands.some((c) => c.verb === 'command.run' && c.args?.command === 'RESTART_COUATL')
      ).toBe(false)
      await page.getByText('Confirm restart?').click()
      await expect
        .poll(() => server.receivedCommands.at(-1))
        .toEqual({ verb: 'command.run', args: { command: 'RESTART_COUATL' } })

      // SimBrief's own wide button, its real status text, and the real "reload" command.
      await expect(page.getByText('Reload SimBrief')).toBeVisible()
      await expect(page.getByText('Plan loaded')).toBeVisible()
      await page.getByText('Reload SimBrief').click()
      await expect
        .poll(() => server.receivedCommands.at(-1))
        .toEqual({ verb: 'command.run', args: { command: 'RELOAD_SIMBRIEF' } })
      await expect(page.getByText('Downloading...')).toBeVisible()

      // Opening the menu sends the real command real GSX remotes send (menu.js's own
      // `cmd(closed ? "menu.toggle" : "menu.close")`) — not just passively mirroring state.
      await page.getByText('GSX Menu').click()
      await expect.poll(() => server.receivedCommands.some((c) => c.verb === 'menu.toggle')).toBe(true)
    } finally {
      await cleanup()
      await server.stop()
    }
  })

  test('an important GSX menu interrupts the whole app from another tab', async () => {
    const server = await FakeGsxRemoteServer.start()
    const { window: page, cleanup } = await launchApp()
    try {
      await page.getByRole('tab', { name: 'Settings' }).click()
      await page.getByRole('tab', { name: 'GSX' }).click()
      const gsxRemoteCard = page.locator('[data-slot="card"]').filter({ hasText: 'GSX Remote Control' })
      await gsxRemoteCard.getByLabel('Host').fill('127.0.0.1')
      const portInput = gsxRemoteCard.getByLabel('Port')
      await portInput.fill(String(server.port))
      await portInput.blur()
      await gsxRemoteCard.getByRole('switch').click()
      await server.waitForConnection()
      server.sendSnapshot(VHHH_BOOT_SNAPSHOT)

      // Land back on Fleet — GSX's own important menus must reach the user wherever they are,
      // not only while the GSX tab happens to be open (Callum's explicit requirement).
      await page.getByRole('tab', { name: 'Fleet' }).click()

      server.sendPatch('menuShown', true)
      server.sendPatch('menu', PUSHBACK_DIRECTION_MENU)

      await expect(page.getByRole('dialog').getByText('GSX needs your input')).toBeVisible()
      await expect(page.getByText('Select pushback direction')).toBeVisible()

      // GSX goes away: nothing can answer it, so the question goes too. It comes back when GSX does and still asks.
      server.dropConnections()
      await expect(page.getByRole('dialog')).not.toBeVisible()
      await server.waitForConnection()
      server.sendSnapshot({ ...VHHH_BOOT_SNAPSHOT, menu: PUSHBACK_DIRECTION_MENU, menuShown: true })
      await expect(page.getByRole('dialog').getByText('GSX needs your input')).toBeVisible()
      await page.getByRole('button', { name: 'RED - Facing South onto B9' }).click()

      await expect
        .poll(() => server.receivedCommands.at(-1))
        .toEqual({ verb: 'menu.pick', args: { index: 0 } })
      // Picking an entry doesn't dismiss the dialog itself (GsxRemotePanel's own comment:
      // "doing so would just make the dialog flash closed then reopen") — GSX answering
      // with a new, different menu (or none) is what actually closes it. Confirm both, not
      // just the command that was sent.
      server.sendPatch('menuShown', false)
      server.sendPatch('menu', {
        title: '',
        header: '',
        subtitle: '',
        entries: [],
        icons: [],
        disabled: [],
        layout: ''
      })
      await expect(page.getByRole('dialog')).not.toBeVisible()
    } finally {
      await cleanup()
      await server.stop()
    }
  })

  test("GSX's gate search filters live as you type and picks by the real index", async () => {
    const server = await FakeGsxRemoteServer.start()
    const { window: page, cleanup } = await launchApp()
    try {
      await page.getByRole('tab', { name: 'Settings' }).click()
      await page.getByRole('tab', { name: 'GSX' }).click()
      const gsxRemoteCard = page.locator('[data-slot="card"]').filter({ hasText: 'GSX Remote Control' })
      await gsxRemoteCard.getByLabel('Host').fill('127.0.0.1')
      const portInput = gsxRemoteCard.getByLabel('Port')
      await portInput.fill(String(server.port))
      await portInput.blur()
      await gsxRemoteCard.getByRole('switch').click()
      await server.waitForConnection()
      server.sendSnapshot(VHHH_BOOT_SNAPSHOT)

      await page.getByRole('tab', { name: 'Ground services' }).click()
      // What GSX sends once "Search parking..." is picked (real round-11 sequence).
      server.sendPatch('menuShown', true)
      server.sendPatch('menu', GATE_SEARCH_MENU)
      server.sendPatch('search', { active: true, session: 1 })

      const box = page.getByRole('searchbox', { name: 'Search parking...' })
      await expect(box).toBeVisible()
      await expect(page.getByRole('button', { name: 'Parking 347 - Ramp Cargo' })).toBeVisible()

      await box.pressSequentially('73')
      await expect
        .poll(() => server.receivedCommands.filter((c) => c.verb === 'menu.search').map((c) => c.args?.text))
        .toEqual(['7', '73'])

      server.sendPatch('menu', GATE_SEARCH_FILTERED_73)
      const gate73 = page.getByRole('button', { name: 'Gate 73 with Safedock© - Heavy - 1x /J (too small)' })
      await expect(gate73).toBeVisible()
      await expect(page.getByRole('button', { name: 'Parking 347 - Ramp Cargo' })).not.toBeVisible()
      await gate73.click()
      await expect
        .poll(() => server.receivedCommands.at(-1))
        .toEqual({ verb: 'menu.pick', args: { index: 0 } })

      server.sendPatch('search', { active: false, session: 1 })
      await expect(box).not.toBeVisible()
    } finally {
      await cleanup()
      await server.stop()
    }
  })
})
