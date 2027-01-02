import { join } from 'node:path'
import { launchApp, type LaunchedApp, type LaunchAppOptions } from './launch-app'
import { test } from '@playwright/test'

/**
 * Skips a multi-device test in a build made with WINGLOG_MULTI_DEVICE=0, where the run mode cannot be chosen, and fails it when
 * WINGLOG_E2E_MULTI=1 is set (`npm run test:e2e` and `npm run test:e2e:multi` both set it): a run that was meant to launch clients must
 * never go green by skipping every one of them (a client that failed to start on every launch passed a whole e2e run that way, 2026-11-22).
 *
 * @param multiDevice Whether the built app has the multi-device flag (`appGetCapabilities().multiDevice`).
 */
export function skipWithoutMultiDevice(multiDevice: boolean): void {
  if (multiDevice) return
  if (process.env['WINGLOG_E2E_MULTI'] === '1') {
    throw new Error(
      'The multi-device run needs a build with multi-device, and this one was made with WINGLOG_MULTI_DEVICE=0'
    )
  }
  test.skip(true, 'needs a build with multi-device (not WINGLOG_MULTI_DEVICE=0)')
}

/**
 * Gives a sim PC launched on macOS a replay for its sim and a loopback address. A profile with stored client mode still launches as a client.
 * @param options The isolated profile and any fixture the test needs.
 * @returns The launched app.
 */
export function launchMultiDeviceApp(options: LaunchAppOptions = {}): Promise<LaunchedApp> {
  if (process.platform !== 'darwin' || process.env.WINGLOG_E2E_MULTI !== '1') return launchApp(options)
  const env = {
    WINGLOG_E2E_LAN_ADDRESS: '127.0.0.1',
    WINGLOG_E2E_FIXTURE: join(process.cwd(), 'src/main/tracking/__fixtures__/short-hop-egll-egcc.ndjson'),
    // Tests that need a moving aircraft pass their own fixture. Otherwise stay parked at the start.
    WINGLOG_E2E_REPLAY_HOLD: options.env?.WINGLOG_E2E_FIXTURE ? '0' : '1',
    ...options.env
  }
  return launchApp({ ...options, env })
}
