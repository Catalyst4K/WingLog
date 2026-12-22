import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { clickThatQuits } from './click-that-quits'
import { launchMultiDeviceApp as launchApp, skipWithoutMultiDevice } from './multi-device-build'

test('a computer that cannot host the sim starts as a second computer, as a released Mac app does', async () => {
  test.skip(process.platform === 'win32', 'Windows can host the sim')
  const app = await launchApp({ env: { WINGLOG_E2E_SIM_PC: '' } })
  try {
    const capabilities = await app.window.evaluate(() => window.winglog.appGetCapabilities())
    skipWithoutMultiDevice(capabilities.multiDevice)
    expect(capabilities).toMatchObject({ runMode: 'client', canHostSim: false })
    expect(await app.window.evaluate(() => window.winglog.lanGetStatus())).toBeUndefined()
  } finally {
    await app.cleanup()
  }
})

// Part 1 of winglog-backend's docs/plans/multi-device.md: a client starts none of the host's services. Needs a build with the multi-device
// flag (`npm run test:e2e:multi`); in a release-style build the run mode cannot be chosen and the test skips itself.
test('a client starts none of the host services and offers none of their settings, and the host comes back', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-runmode-'))
  try {
    const first = await launchApp({ userDataDir })
    try {
      const capabilities = await first.window.evaluate(() => window.winglog.appGetCapabilities())
      skipWithoutMultiDevice(capabilities.multiDevice)
      expect(capabilities.runMode).toBe('host')
      // The host answers its own services' channels for real.
      expect(await first.window.evaluate(() => window.winglog.lanGetStatus())).toMatchObject({
        listening: false
      })
      await first.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
      // The choice applies at the next launch, not to this run.
      expect((await first.window.evaluate(() => window.winglog.appGetCapabilities())).runMode).toBe('host')
    } finally {
      await first.cleanup()
    }

    const client = await launchApp({ userDataDir })
    try {
      const capabilities = await client.window.evaluate(() => window.winglog.appGetCapabilities())
      expect(capabilities).toMatchObject({ runMode: 'client', multiDevice: true })
      // The header draws the link as lights, with the state for a screen reader; the sim's own lights are not drawn.
      await expect(client.window.getByText('No sim PC paired')).toBeAttached()
      await expect(client.window.getByText(/^Sim: /)).toHaveCount(0)
      // Nothing started the second screen: its channel is answered with nothing, not a status.
      expect(await client.window.evaluate(() => window.winglog.lanGetStatus())).toBeUndefined()
      // A channel the link takes over from the settings handlers answers from the link (nothing while no sim PC is paired), and the app started.
      expect(await client.window.evaluate(() => window.winglog.settingsGetTracking())).toBeNull()
      expect(await client.window.evaluate(() => window.winglog.settingsGetGsxRemote())).toMatchObject({
        enabled: false
      })
      // The Mac twin opens on Home like the PC (home-page.md, D2); with no sim PC paired, its pane offers the pairing.
      await expect(client.window.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
      await expect(client.window.getByText('Pair with your sim PC')).toBeVisible()
      // A wide window, so Settings lists its pages down the side (a narrow one has a picker instead).
      await client.window.setViewportSize({ width: 1400, height: 900 })
      await client.window.getByRole('tab', { name: 'Settings' }).click()
      // The pages of what only the sim PC runs are not in the list; the client's own are, and so is Devices, which pairs it.
      await expect(client.window.getByRole('tab', { name: 'SimBrief and Navigraph' })).toBeVisible()
      for (const name of ['GSX', 'ATC', 'Online network', 'Navdata'])
        await expect(client.window.getByRole('tab', { name, exact: true })).toHaveCount(0)
      await client.window.getByRole('tab', { name: /^Devices/ }).click()
      await expect(client.window.getByRole('heading', { name: 'This computer' })).toBeVisible()
      await expect(client.window.getByRole('heading', { name: 'On your home network' })).toHaveCount(0)
      await client.window.getByRole('button', { name: 'Add a device' }).click()
      const connect = client.window.getByRole('dialog')
      await expect(connect.getByRole('heading', { name: 'Connect to a sim PC' })).toBeVisible()
      await expect(connect.getByRole('textbox', { name: 'Pairing code' })).toBeVisible()
      await client.window.keyboard.press('Escape')
      await expect(connect).toHaveCount(0)
      // Fleet, Logbook and Dispatch are the client's own and work as ever.
      await client.window.getByRole('tab', { name: 'Fleet' }).click()
      await expect(client.window.getByRole('heading', { name: 'Fleet' })).toBeVisible()
      await client.window.evaluate(() => window.winglog.settingsSetRunMode('host'))
    } finally {
      await client.cleanup()
    }

    const host = await launchApp({ userDataDir })
    try {
      expect((await host.window.evaluate(() => window.winglog.appGetCapabilities())).runMode).toBe('host')
      await expect(host.window.getByText(/^Sim: /)).toBeAttached()
      expect(await host.window.evaluate(() => window.winglog.lanGetStatus())).toMatchObject({
        listening: false
      })
    } finally {
      await host.cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})

// Step 2 of the same plan: a new install on a PC is asked which computer it is, and "connects" leads to a client that reaches pairing.
test('a new PC that says it connects to the sim PC restarts as a client and ends its setup on Connect', async () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-firstmode-'))
  try {
    const first = await launchApp({ userDataDir, keepSetup: true })
    try {
      const page = first.window
      const capabilities = await page.evaluate(() => window.winglog.appGetCapabilities())
      skipWithoutMultiDevice(capabilities.multiDevice)
      await page.getByRole('button', { name: 'Get started' }).click()
      await page.getByRole('radio', { name: 'This computer connects to the sim PC' }).check()
      // Restart now only quits in a test (e2e-relaunch.ts): the next launch below is the restart.
      await clickThatQuits(first.app, page.getByRole('button', { name: 'Restart WingLog' }))
    } finally {
      await first.cleanup()
    }

    const client = await launchApp({ userDataDir, keepSetup: true })
    try {
      const page = client.window
      expect((await page.evaluate(() => window.winglog.appGetCapabilities())).runMode).toBe('client')
      const setup = page.getByRole('dialog', { name: 'Welcome to WingLog' })
      await expect(setup.getByText('Step 1 of 5')).toBeVisible()
      // Only the setup is up: Connect to a sim PC comes at its end, not on top of it.
      await expect(page.getByRole('dialog')).toHaveCount(1)
      await page.getByRole('button', { name: 'Get started' }).click()
      for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.getByText(/no need to add or import them here/)).toBeVisible()
      await page.getByRole('button', { name: 'Finish' }).click()
      const connect = page.getByRole('dialog')
      await expect(connect.getByRole('heading', { name: 'Connect to a sim PC' })).toBeVisible()
      await expect(connect.getByRole('textbox', { name: 'Pairing code' })).toBeVisible()
      // Left for later: the empty Fleet and Logbook say where their rows come from, add nothing of their own, and lead back here.
      await page.keyboard.press('Escape')
      await expect(connect).toHaveCount(0)
      await expect(page.getByRole('tab', { name: 'Settings', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await page.getByRole('tab', { name: 'Home', exact: true }).click()
      await expect(page.getByText('Pair with your sim PC')).toBeVisible()
      const arrives = 'Your fleet and logbook arrive from the sim PC once this computer is paired with it.'
      for (const tab of ['Logbook', 'Fleet']) {
        await page.getByRole('tab', { name: tab }).click()
        await expect(page.getByText(arrives)).toBeVisible()
      }
      await expect(page.getByRole('button', { name: 'New aircraft' })).toHaveCount(0)
      await page.getByRole('button', { name: 'Connect to a sim PC' }).click()
      await expect(connect.getByRole('textbox', { name: 'Pairing code' })).toBeVisible()
    } finally {
      await client.cleanup()
    }
  } finally {
    rmSync(userDataDir, { recursive: true, force: true })
  }
})
