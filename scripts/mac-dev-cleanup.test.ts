/** Exercise cleanup on disposable build outputs, without signing or launching an app. */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'

const moduleUrl = pathToFileURL(resolve('scripts/mac-dev-cleanup.mjs')).href
let cwd: string
let app: string
let dmg: string

function output(arch: string, folder: string): { app: string; dmg: string } {
  const made = {
    app: join(cwd, 'release', folder, 'WingLog.app'),
    dmg: join(cwd, `release/WingLog-Dev-2.0.0.d3-mac-${arch}.dmg`)
  }
  mkdirSync(made.app, { recursive: true })
  writeFileSync(made.dmg, '')
  return made
}

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'winglog-cleanup-')))
  ;({ app, dmg } = output('arm64', 'mac-arm64'))
})

afterEach(() => rmSync(cwd, { recursive: true, force: true }))

/** Checks then removes, in the test's folder. `between` runs after the checks. Returns what each check was given. */
function run(
  options: { check?: string; launchable?: string; running?: boolean; started?: number; between?: string } = {}
): [string, string, boolean][] {
  const script = `import { removeMacDevApps, verifyMacDevApps } from '${moduleUrl}';
    import * as fs from 'node:fs';
    const checks = [];
    const check = (...args) => { checks.push(args); (${options.check ?? '() => {}'})(...args) };
    const verified = verifyMacDevApps('2.0.0.d3', ${options.started ?? 0}, check, ${options.launchable ?? '() => true'});
    ${options.between ?? ''};
    removeMacDevApps(verified, () => ${options.running ?? false});
    process.stdout.write(JSON.stringify(checks) + '\\n')`
  const printed = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe'
  })
  return JSON.parse(printed.trim().split('\n').at(-1)!)
}

it('removes only the verified app and retains the DMG and adjacent files', () => {
  const other = join(app, '../other.txt')
  writeFileSync(other, '')
  expect(run()).toEqual([[app, dmg, true]])
  expect(existsSync(app)).toBe(false)
  expect(existsSync(dmg)).toBe(true)
  expect(existsSync(other)).toBe(true)
})

it('checks an app this Mac cannot start without starting it, and keeps it', () => {
  const intel = output('x64', 'mac')
  expect(run({ launchable: "(arch) => arch === 'arm64'" })).toEqual([
    [app, dmg, true],
    [intel.app, intel.dmg, false]
  ])
  expect(existsSync(app)).toBe(false)
  expect(existsSync(intel.app)).toBe(true)
})

it('removes nothing when any app fails its check', () => {
  const intel = output('x64', 'mac')
  expect(() =>
    // Split on either separator: this runs on Windows too, where the path has backslashes.
    run({ check: "(app) => { if (app.split(/[/\\\\]/).includes('mac')) throw Error('bad signature') }" })
  ).toThrow('bad signature')
  expect(existsSync(app)).toBe(true)
  expect(existsSync(intel.app)).toBe(true)
})

it('still checks an app that is running, and keeps it', () => {
  expect(run({ running: true })).toHaveLength(1)
  expect(existsSync(app)).toBe(true)
})

it('removes an app that macOS stamped while it was being checked', () => {
  // Starting an app makes macOS add its own attributes to the folder: the change time moves, the contents do not.
  run({ check: '(app) => fs.chmodSync(app, 0o700)' })
  expect(existsSync(app)).toBe(false)
})

it('keeps an app that was replaced after its check', () => {
  const swap = `fs.renameSync(${JSON.stringify(app)}, 'old.app'); fs.mkdirSync(${JSON.stringify(app)})`
  run({ between: swap })
  expect(existsSync(app)).toBe(true)
})

it('ignores stale outputs and builds without an installer', () => {
  expect(run({ started: Date.now() + 60_000 })).toEqual([])
  // A new app beside an old installer. (The app's own age cannot be set back: it is the time the system last changed the folder.)
  utimesSync(dmg, 1, 1)
  expect(run({ started: 2000 })).toEqual([])
  renameSync(dmg, join(cwd, 'moved.dmg'))
  expect(run()).toEqual([])
  expect(existsSync(app)).toBe(true)
})

it('refuses redirected output directories', () => {
  const outside = join(cwd, 'elsewhere')
  mkdirSync(join(outside, 'WingLog.app'), { recursive: true })
  const folder = join(cwd, 'release/mac-arm64')
  rmSync(folder, { recursive: true })
  symlinkSync(outside, folder, 'junction')
  expect(() => run()).toThrow('Unexpected build path')
  expect(existsSync(app)).toBe(true)
})
