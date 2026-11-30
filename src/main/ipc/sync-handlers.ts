/**
 * Cloud sync (winglog-backend/docs/plans/cloud-sync.md): the debounced background sync that
 * follows each local change, and the account and sync IPC. Every channel is a query
 * (coding-standards.md §9) between this device's database and the backend.
 */
import { localWriteHappened } from '../sync/local-write-hints'
import { runLogged } from '../logging/run-logged'
import type { IpcMain } from 'electron'
import { IpcChannels } from '@shared/ipc'
import type { CloudSyncController } from '../sync/cloud-sync-controller'

/** How long after the last local change the background sync runs, in milliseconds. */
export const BACKGROUND_SYNC_DELAY_MS = 2000

/** The longest password sent to the service, as its own limit (1024) has it. */
const MAX_PASSWORD_CHARS = 1024
/** As the service has them: an address up to 254 characters, a code typed from an email up to 32. */
const MAX_EMAIL_CHARS = 254
const MAX_CODE_CHARS = 32
/** The invite code is the service's provisioning secret, which has no limit of its own; this is well past any real one and under what a header can carry. */
const MAX_INVITE_CHARS = 512

/**
 * @param value Something from the window.
 * @param max The longest allowed.
 * @param what Named in the error.
 * @returns The text.
 * @throws When it is not a non-empty text within the limit.
 */
function boundedText(value: unknown, max: number, what: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max)
    throw new Error(`Invalid ${what}`)
  return value
}

/**
 * The push-on-mutation half of cloud sync (winglog-backend/docs/plans/cloud-sync-v2.md #3).
 *
 * Debounced rather than one sync per write, so a burst (a fleet import, a fast sequence of
 * tracking writes) doesn't fire a sync per row. syncNow() is already a full pull-then-push cycle
 * across all four tables, reusing the same cursor-based mechanism "Sync now" and pull-on-launch
 * use rather than a bespoke single-row push path, per the coding standards' simple-over-clever
 * principle. Offline is the normal case, not the exception: a failed attempt just leaves
 * lastSyncedAt where it was, so the very next successful sync (the next write, app relaunch, or
 * manual "Sync now") naturally re-covers whatever this one missed — no separate retry/outbox
 * needed.
 *
 * @param cloudSync The sync controller.
 * @returns `scheduleBackgroundSync`: call after any local change; a no-op when signed out.
 */
export function createBackgroundSync(
  cloudSync: Pick<CloudSyncController, 'getStatus' | 'syncNow'>
): () => void {
  let timer: NodeJS.Timeout | null = null
  return () => {
    // The twin link wants to know about every write, signed in to the cloud or not.
    localWriteHappened()
    if (!cloudSync.getStatus().loggedIn) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => runLogged('background sync', cloudSync.syncNow()), BACKGROUND_SYNC_DELAY_MS)
  }
}

/** How often an open, signed-in app pulls other devices' changes, in milliseconds. */
export const PERIODIC_SYNC_INTERVAL_MS = 10 * 60 * 1000

/**
 * Syncs on a timer while the app is open, so a change made on another device arrives without a
 * relaunch. A no-op while signed out; a failed attempt is picked up by the next one.
 *
 * @param cloudSync The sync controller.
 * @returns Stops the timer.
 */
export function startPeriodicSync(cloudSync: Pick<CloudSyncController, 'getStatus' | 'syncNow'>): () => void {
  const timer = setInterval(() => {
    if (cloudSync.getStatus().loggedIn) runLogged('periodic sync', cloudSync.syncNow())
  }, PERIODIC_SYNC_INTERVAL_MS)
  timer.unref()
  return () => clearInterval(timer)
}

/**
 * Registers the account and sync channels — only when the build has cloud sync
 * (docs/plans/public-release-v1.md, Decision 1), which public builds don't. The controller still
 * runs in a public build (pull-on-launch and background sync stay harmless when signed out, which
 * a public build always is: there's no public signup route to have got an account through), but
 * these five channels, the only way to sign in or trigger a sync, don't exist at all rather than
 * existing and refusing. See src/shared/build-flags.d.ts.
 *
 * @param ipcMain Electron's IPC.
 * @param deps The sync controller, and whether this build has cloud sync.
 */
export function registerSyncHandlers(
  ipcMain: IpcMain,
  { cloudSync, enabled }: { cloudSync: CloudSyncController; enabled: boolean }
): void {
  if (!enabled) return
  ipcMain.handle(IpcChannels.authLogin, (_event, email: unknown, password: unknown) =>
    cloudSync.login(
      boundedText(email, MAX_EMAIL_CHARS, 'email'),
      boundedText(password, MAX_PASSWORD_CHARS, 'password')
    )
  )
  ipcMain.handle(IpcChannels.authSignup, (_event, email: unknown, password: unknown, inviteCode: unknown) =>
    cloudSync.signup(
      boundedText(email, MAX_EMAIL_CHARS, 'email'),
      boundedText(password, MAX_PASSWORD_CHARS, 'password'),
      boundedText(inviteCode, MAX_INVITE_CHARS, 'invite code')
    )
  )
  ipcMain.handle(IpcChannels.authLogout, () => cloudSync.logout())
  ipcMain.handle(IpcChannels.authDeleteAccount, (_event, password: unknown) =>
    cloudSync.deleteAccount(boundedText(password, MAX_PASSWORD_CHARS, 'password'))
  )
  ipcMain.handle(IpcChannels.authForgotPassword, (_event, email: unknown) =>
    cloudSync.forgotPassword(boundedText(email, MAX_EMAIL_CHARS, 'email'))
  )
  ipcMain.handle(IpcChannels.authResetPassword, (_event, email: unknown, code: unknown, password: unknown) =>
    cloudSync.resetPassword(
      boundedText(email, MAX_EMAIL_CHARS, 'email'),
      boundedText(code, MAX_CODE_CHARS, 'code'),
      boundedText(password, MAX_PASSWORD_CHARS, 'password')
    )
  )
  ipcMain.handle(IpcChannels.syncNow, () => cloudSync.syncNow({ manual: true }))
  ipcMain.handle(IpcChannels.syncStatus, () => cloudSync.getStatus())
}
