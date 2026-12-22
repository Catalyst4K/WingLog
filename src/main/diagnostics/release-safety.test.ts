import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The dev build (diagnostic logging, flight capture) must never be what ships. The flag is
 * only set by the packaging scripts that `package:win:dev` and `package:mac:dev` run, which name
 * what they build "WingLog-Dev-…", so the two can't be mixed up (winglog-backend robustness/dev-build.md).
 */
const scripts = (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> })
  .scripts

const DEV_SCRIPTS = ['package:win:dev:numbered', 'package:mac:dev:numbered']

describe('dev build release safety', () => {
  it('no CI workflow sets the dev-build flag', () => {
    const dir = join('.github', 'workflows')
    for (const file of readdirSync(dir)) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toContain('WINGLOG_DEV_BUILD')
    }
  })

  it('only the dev packaging scripts set it, and what they build is named as the dev build', () => {
    const setting = Object.entries(scripts).filter(([, command]) => command.includes('WINGLOG_DEV_BUILD'))
    expect(setting.map(([name]) => name)).toEqual(DEV_SCRIPTS)
    // The number is in the file name; electron-builder stops if it is missing, so no dev installer goes unnumbered.
    expect(scripts['package:win:dev:numbered']).toContain(
      '-c.win.artifactName=${productName}-Dev-${env.WINGLOG_BUILD_LABEL}-win-'
    )
    expect(scripts['package:mac:dev:numbered']).toContain(
      '-c.mac.artifactName=${productName}-Dev-${env.WINGLOG_BUILD_LABEL}-mac-'
    )
    expect(scripts['package:win']).not.toContain('WINGLOG_DEV_BUILD')
    expect(scripts['package:mac']).not.toContain('WINGLOG_DEV_BUILD')
  })

  it('a dev build is numbered before it is packaged, and a release build never is', () => {
    for (const os of ['win', 'mac']) {
      expect(scripts[`package:${os}:dev`]).toBe(
        `node scripts/dev-build-number.mjs package:${os}:dev:numbered`
      )
      expect(scripts[`package:${os}`]).not.toContain('dev-build-number')
      expect(scripts[`package:${os}`]).not.toContain('WINGLOG_BUILD_LABEL')
    }
  })
})

describe('cloud sync release safety', () => {
  it('no CI workflow opts in to cloud sync or the dev build', () => {
    const dir = join('.github', 'workflows')
    for (const file of readdirSync(dir)) {
      const text = readFileSync(join(dir, file), 'utf8')
      expect(text, file).not.toContain('WINGLOG_CLOUD_SYNC')
      expect(text, file).not.toContain('WINGLOG_DEV_BUILD')
    }
  })

  it('no script except the dev packaging ones turns sync or the dev build on', () => {
    for (const [name, command] of Object.entries(scripts)) {
      if (DEV_SCRIPTS.includes(name)) continue
      expect(command, name).not.toContain('WINGLOG_CLOUD_SYNC')
      expect(command, name).not.toContain('WINGLOG_DEV_BUILD')
    }
  })
})

describe('multi-device release safety', () => {
  it('no packaging script or CI workflow leaves two computers out of what ships', () => {
    const dir = join('.github', 'workflows')
    for (const file of readdirSync(dir)) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toContain('WINGLOG_MULTI_DEVICE')
    }
    for (const [name, command] of Object.entries(scripts)) {
      if (name.startsWith('package')) expect(command, name).not.toContain('WINGLOG_MULTI_DEVICE')
    }
  })
})
