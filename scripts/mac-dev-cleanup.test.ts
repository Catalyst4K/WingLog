/** Exercise cleanup on disposable build outputs, without signing or launching an app. */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'

const moduleUrl = pathToFileURL(resolve('scripts/mac-dev-cleanup.mjs')).href
let cwd: string
let app: string
let dmg: string

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'winglog-cleanup-'))
  app = join(cwd, 'release/mac-arm64/WingLog.app')
  dmg = join(cwd, 'release/WingLog-Dev-2.0.0.d3-mac-arm64.dmg')
  mkdirSync(app, { recursive: true })
  writeFileSync(dmg, '')
})

afterEach(() => rmSync(cwd, { recursive: true, force: true }))

function run(check = '() => {}', running = false, start = 0): void {
  const script = `import { cleanMacDevApps } from '${moduleUrl}';
    cleanMacDevApps('2.0.0.d3', ${start}, ${check}, () => ${running})`
  execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd, stdio: 'pipe' })
}

it('removes only the verified app and retains the DMG and adjacent files', () => {
  const other = join(app, '../other.txt')
  writeFileSync(other, '')
  run()
  expect(existsSync(app)).toBe(false)
  expect(existsSync(dmg)).toBe(true)
  expect(existsSync(other)).toBe(true)
})

it('keeps the app when verification fails or the app is running', () => {
  expect(() => run('() => { throw Error("failed") }')).toThrow()
  expect(existsSync(app)).toBe(true)
  run(undefined, true)
  expect(existsSync(app)).toBe(true)
})

it('ignores stale outputs and builds without an installer', () => {
  run(undefined, false, Date.now() + 60000)
  expect(existsSync(app)).toBe(true)
  rmSync(dmg)
  run()
  expect(existsSync(app)).toBe(true)
})

it('refuses redirected output directories', () => {
  const outside = join(cwd, 'elsewhere')
  mkdirSync(join(outside, 'WingLog.app'), { recursive: true })
  const folder = join(cwd, 'release/mac-arm64')
  rmSync(folder, { recursive: true })
  symlinkSync(outside, folder, 'junction')
  expect(() => run()).toThrow()
  expect(existsSync(app)).toBe(true)
})
