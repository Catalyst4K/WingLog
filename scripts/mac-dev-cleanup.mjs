/** Verify local Mac dev packages before removing only their unpacked WingLog bundles. */
import { execFileSync } from 'node:child_process'
import console from 'node:console'
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

function verify(app, dmg) {
  execFileSync('hdiutil', ['verify', dmg], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  const profile = mkdtempSync(join(tmpdir(), 'winglog-smoke-'))
  try {
    execFileSync(join(app, 'Contents/MacOS/WingLog'), [`--user-data-dir=${profile}`], {
      env: { ...process.env, WINGLOG_SMOKE_TEST: '1' },
      stdio: 'inherit',
      timeout: 30000,
      killSignal: 'SIGKILL'
    })
    if (!existsSync(join(profile, 'winglog.db')))
      throw new Error('Smoke test did not initialise its database')
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
}

function inUse(app) {
  return execFileSync('ps', ['-axo', 'comm='], { encoding: 'utf8' }).includes(app + '/')
}

/** Ignore old outputs and directory-only builds. Verify every candidate before removing any. */
export function cleanMacDevApps(label, started, check = verify, running = inUse) {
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
    if (running(app)) {
      console.warn(`Keeping running app: ${app}`)
      continue
    }
    check(app, dmg)
    verified.push({ app, bundle })
  }
  for (const { app, bundle } of verified) {
    const current = lstatSync(app)
    if (
      realpathSync(app) !== app ||
      current.ino !== bundle.ino ||
      current.ctimeMs !== bundle.ctimeMs ||
      running(app)
    ) {
      console.warn(`Keeping changed or running app: ${app}`)
      continue
    }
    rmSync(app, { recursive: true })
    console.log(`Removed verified dev build output: ${app}`)
  }
}
