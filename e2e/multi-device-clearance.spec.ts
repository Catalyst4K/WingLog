import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { FakeBeyondAtcServer } from './beyondatc-server'
import { freePort, openPhone } from './lan-device'
import { launchApp } from './launch-app'
import { skipWithoutMultiDevice } from './multi-device-build'

// Step 4 of flight-456-notes.md (the WingLog plans): "Update procedure from ATC clearance?" is shown by every screen, and
// answering it on one closes it on the others. Three screens on loopback: the sim PC's window, a phone's page and a twin, with a fake
// BeyondATC sending the sim PC real InfoBoxes (needs the multi-device build: `npm run test:e2e:multi`).

/**
 * @param page A screen.
 * @returns Its clearance prompt.
 */
function prompt(page: Page): ReturnType<Page['getByRole']> {
  return page.getByRole('dialog').filter({ hasText: 'Update procedure from ATC clearance?' })
}

test('a clearance answered on one screen closes its prompt on the others, and a screen opened afterwards is not asked', async () => {
  test.setTimeout(120_000)
  const clientDir = mkdtempSync(join(tmpdir(), 'winglog-e2e-client-'))
  const port = await freePort()
  const beyondAtc = await FakeBeyondAtcServer.start()
  try {
    // The client's first launch only chooses the client run mode, which applies from the next launch.
    const setup = await launchApp({ userDataDir: clientDir })
    try {
      const capabilities = await setup.window.evaluate(() => window.winglog.appGetCapabilities())
      skipWithoutMultiDevice(capabilities.multiDevice)
      await setup.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
    } finally {
      await setup.cleanup()
    }

    const host = await launchApp({ env: { ...beyondAtc.env, WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1' } })
    try {
      const codes = await host.window.evaluate(async (lanPort) => {
        const api = window.winglog
        const aircraft = await api.aircraftCreate({ registration: 'G-TEST', icaoType: 'A320' })
        await api.flightCreate({ aircraftId: aircraft.id, depIcao: 'ZJSY', arrIcao: 'VHHH' })
        await api.lanSetSettings({ enabled: true, twinEnabled: true, port: lanPort })
        await api.settingsSetBeyondAtc({ enabled: true, host: '127.0.0.1' })
        return {
          phone: (await api.lanStartPairing()).pairing?.code ?? '',
          twin: (await api.lanStartPairing('twin')).twinPairing?.code ?? ''
        }
      }, port)
      await beyondAtc.waitForConnection()

      const client = await launchApp({ userDataDir: clientDir })
      try {
        await client.window.evaluate(([address, pairing]) => window.winglog.hostLinkPair(address, pairing), [
          `127.0.0.1:${port}`,
          codes.twin
        ] as const)
        await expect(client.window.getByText(/^Connected to the sim PC/)).toBeAttached({ timeout: 15_000 })
        await expect(client.window.getByRole('tab', { name: 'BeyondATC' })).toBeVisible({ timeout: 15_000 })
        const phone = await openPhone(host.app, `http://127.0.0.1:${port}/#code=${codes.phone}`)
        await expect(phone.getByRole('navigation')).toBeVisible()

        const screens = { pc: host.window, twin: client.window, phone }
        const everyScreen = Object.values(screens)

        // Each STAR differs from the one before and from the flight's choice, so each set of boxes asks its own question.
        const offer = async (star: string): Promise<void> => {
          beyondAtc.sendLines(`InfoBoxes: [{"title":"STAR","info":"${star}"}]`)
          for (const screen of everyScreen) await expect(prompt(screen)).toContainText(star)
        }
        const expectClosedEverywhere = async (): Promise<void> => {
          for (const screen of everyScreen) await expect(prompt(screen)).toHaveCount(0)
        }

        // Dismiss changes no selection, so only the answer itself can close the other screens. Once from the phone, once from the twin.
        await offer('LOGA2H')
        await prompt(screens.phone).getByRole('button', { name: 'Dismiss' }).click()
        await expectClosedEverywhere()

        await offer('KAMI2A')
        await prompt(screens.twin).getByRole('button', { name: 'Dismiss' }).click()
        await expectClosedEverywhere()

        // Update on the PC: the flight takes the STAR, and the prompt goes from the other two.
        await offer('SIER7B')
        await prompt(screens.pc).getByRole('button', { name: 'Update' }).click()
        await expectClosedEverywhere()
        await expect
          .poll(() => host.window.evaluate(() => window.winglog.trackingGetProcedureSelection()))
          .toMatchObject({ starIdent: 'SIER7B' })

        // A screen opened while the question is up asks it at once, without waiting for BeyondATC to change anything (step 6).
        await offer('CANT3A')
        await phone.reload()
        await expect(prompt(phone)).toContainText('CANT3A')

        // A screen opened after a Dismiss is not asked, though the flight's choice still differs from the clearance. The station the
        // sim PC is tuned to is changed too, so the reopened page has something to show that it got the state.
        beyondAtc.sendLines('Facility: Brisbane Delivery|118.850')
        await prompt(screens.pc).getByRole('button', { name: 'Dismiss' }).click()
        await expectClosedEverywhere()
        await phone.reload()
        await phone.getByRole('navigation').getByRole('button', { name: 'BeyondATC' }).click()
        await expect(phone.getByText('Brisbane Delivery').first()).toBeVisible()
        // The offer is worked out just after the state arrives: give it that moment before saying there is none.
        await phone.waitForTimeout(1_000)
        await expect(prompt(phone)).toHaveCount(0)
        // And the reopened page was listening all along: the next clearance reaches it.
        await offer('ABBE3A')
      } finally {
        await client.cleanup()
      }
    } finally {
      await host.cleanup()
    }
  } finally {
    await beyondAtc.stop()
    rmSync(clientDir, { recursive: true, force: true })
  }
})
