/**
 * After a Mac dev build: checks this build's installers and apps, then removes the unpacked WingLog.app folders the installers already hold.
 * Checking and removing are separate so the build is numbered between them: a failed check means no number, a failed tidy-up does not.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import console from 'node:console'
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

/** How long the packaged app has to start and exit by itself. */
const SMOKE_TIMEOUT_MS = 30_000

/**
 * @param {string} arch The app's processor type.
 * @returns {boolean} Whether this Mac can run it. An Apple Silicon Mac runs an Intel app only with Rosetta installed.
 */
function canLaunch(arch) {
  if (arch === process.arch) return true
  return arch === 'x64' && spawnSync('arch', ['-x86_64', '/usr/bin/true']).status === 0
}

/**
 * Starts the packaged app against a throwaway profile and waits for it to exit. Its logs still go to the usual log folder.
 *
 * @param {string} app The app's folder.
 */
function smokeTest(app) {
  const profile = mkdtempSync(join(tmpdir(), 'winglog-smoke-'))
  const env = { ...process.env, WINGLOG_SMOKE_TEST: '1' }
  delete env.ELECTRON_RUN_AS_NODE // it would start the app as plain Node
  try {
    execFileSync(join(app, 'Contents/MacOS/WingLog'), [`--user-data-dir=${profile}`], {
      env,
      stdio: 'inherit',
      timeout: SMOKE_TIMEOUT_MS,
      killSignal: 'SIGKILL'
    })
    if (!existsSync(join(profile, 'winglog.db')))
      throw new Error('Smoke test did not initialise its database')
  } finally {
    // Electron's helper processes can still be writing for a moment after the app exits.
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

/**
 * @param {string} app The app's folder.
 * @param {string} dmg Its installer.
 * @param {boolean} launch Whether this Mac can start the app.
 */
function verify(app, dmg, launch) {
  execFileSync('hdiutil', ['verify', dmg], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  if (launch) smokeTest(app)
}

/**
 * @param {string} app The app's folder.
 * @returns {boolean} Whether a process is running from it.
 */
function inUse(app) {
  return execFileSync('ps', ['-axo', 'comm='], { encoding: 'utf8' }).includes(app + '/')
}

/**
 * Checks every app this build made that also has an installer. Older outputs and folder-only builds are ignored.
 *
 * @param {string} label The build's number, e.g. 2.0.0.d3.
 * @param {number} started When the build started, in milliseconds.
 * @param {typeof verify} check Checks one app; throws when it is bad.
 * @param {typeof canLaunch} launchable Whether this Mac can run an app of that processor type.
 * @returns {{ app: string, bundle: import('node:fs').Stats }[]} The apps that passed every check and may be removed. One this Mac could not
 *   start is checked but left out.
 */
export function verifyMacDevApps(label, started, check = verify, launchable = canLaunch) {
  const release = resolve('release')
  const verified = []
  for (const [arch, folder] of [
    ['arm64', 'mac-arm64'],
    ['x64', 'mac']
  ]) {
    const dmg = join(release, `WingLog-Dev-${label}-mac-${arch}.dmg`)
    const app = join(release, folder, 'WingLog.app')
    if (!existsSync(dmg) || !existsSync(app)) continue
    const image = lstatSync(dmg)
    const bundle = lstatSync(app)
    if (image.mtimeMs < started || bundle.ctimeMs < started) continue
    if (!image.isFile() || !bundle.isDirectory() || realpathSync(app) !== app || realpathSync(dmg) !== dmg)
      throw new Error(`Unexpected build path: ${app} or ${dmg}`)
    const launch = launchable(arch)
    check(app, dmg, launch)
    if (launch) verified.push({ app, bundle })
    else console.warn(`This Mac can't start the ${arch} app, so it was not smoke-tested. Keeping it: ${app}`)
  }
  return verified
}

/**
 * Removes the apps `verifyMacDevApps` passed, except one that is running or has changed since. The change time is no guide: macOS moves
 * it by stamping the folder when the check starts the app.
 *
 * @param {ReturnType<typeof verifyMacDevApps>} verified The apps that passed.
 * @param {typeof inUse} running Whether an app is running.
 */
export function removeMacDevApps(verified, running = inUse) {
  for (const { app, bundle } of verified) {
    const current = lstatSync(app)
    if (
      realpathSync(app) !== app ||
      current.ino !== bundle.ino ||
      current.mtimeMs !== bundle.mtimeMs ||
      running(app)
    ) {
      console.warn(`Keeping changed or running app: ${app}`)
      continue
    }
    rmSync(app, { recursive: true })
    console.log(`Removed verified dev build output: ${app}`)
  }
}
