import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { devBuildNumber, numberHead, tagBuild } from './dev-build-number-lib.mjs'

describe('devBuildNumber', () => {
  it('starts at d1 with no tags', () => {
    expect(devBuildNumber('2.0.0', [], [])).toEqual({ label: '2.0.0.d1', tag: 'v2.0.0.d1', isNew: true })
  })

  it('keeps the number the commit already has, without tagging it again', () => {
    expect(devBuildNumber('2.0.0', ['v2.0.0.d1', 'v2.0.0.d2'], ['v2.0.0.d1'])).toEqual({
      label: '2.0.0.d1',
      tag: 'v2.0.0.d1',
      isNew: false
    })
  })

  it('takes the highest number plus one, over a gap and as a number', () => {
    expect(devBuildNumber('2.0.0', ['v2.0.0.d2', 'v2.0.0.d10', 'v2.0.0.d9'], []).label).toBe('2.0.0.d11')
  })

  it("ignores other versions' tags, release tags and malformed ones", () => {
    const tags = [
      'v1.7.3',
      'v2.1.0.d7',
      'v12.0.0.d7',
      'v2.0.0',
      'v2.0.0.d',
      'v2.0.0.d07',
      'v2.0.0.d8x',
      'v2x0x0.d9',
      '2.0.0.d9'
    ]
    expect(devBuildNumber('2.0.0', tags, ['v1.7.3']).label).toBe('2.0.0.d1')
  })
})

// A temporary repo with a bare "origin" beside it: no tag is ever made in this repo.
// Each test runs real git many times, which on a busy Windows computer outlasts the default limit.
describe('numberHead', { timeout: 60_000 }, () => {
  const folders: string[] = []
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      // git's object files are read-only, which Windows will not delete.
      for (const name of readdirSync(folder, { recursive: true, encoding: 'utf8' }))
        chmodSync(join(folder, name), 0o700)
      rmSync(folder, { recursive: true, force: true })
    }
  })

  function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  }

  function temporary(): string {
    const folder = mkdtempSync(join(tmpdir(), 'winglog-tags-'))
    folders.push(folder)
    return folder
  }

  function commit(cwd: string, file: string, content = file): void {
    writeFileSync(join(cwd, file), content)
    git(cwd, 'add', file)
    git(cwd, 'commit', '--quiet', '-m', file)
  }

  /** A clone of a new bare origin, or of one given, set up to commit. */
  function computer(origin?: string): { origin: string; cwd: string } {
    const bare = origin ?? temporary()
    if (!origin) git(bare, 'init', '--quiet', '--bare', '--initial-branch=main')
    const cwd = temporary()
    git(cwd, 'clone', '--quiet', bare, '.')
    git(cwd, 'config', 'user.name', 'Test')
    git(cwd, 'config', 'user.email', 'test@example.invalid')
    git(cwd, 'config', 'commit.gpgsign', 'false')
    git(cwd, 'config', 'tag.gpgsign', 'false')
    if (!origin) {
      git(cwd, 'checkout', '--quiet', '-B', 'main')
      commit(cwd, 'one')
      git(cwd, 'push', '--quiet', 'origin', 'main')
    }
    return { origin: bare, cwd }
  }

  /** Numbers the commit and tags it, as a build that succeeds does. */
  function build(cwd: string): string {
    const number = numberHead(cwd, '2.0.0')
    tagBuild(cwd, number)
    return number.label
  }

  /** Runs the script as npm would, with a stand-in for npm that says what it was asked to run and with which number. */
  function runScript(cwd: string, exit = 0, flags: string[] = []): { status: number | null; output: string } {
    const npm = join(temporary(), 'npm-stand-in.cjs')
    writeFileSync(
      npm,
      `console.log(process.argv.slice(2).join(" "), process.env.WINGLOG_BUILD_LABEL, process.env.WINGLOG_BUILD_COMMIT); process.exit(${exit})`
    )
    // Windows ignores the case of a variable's name, so the real npm's must go, however it is spelt.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'npm_execpath')
    )
    const ran = spawnSync(
      process.execPath,
      [resolve('scripts/dev-build-number.mjs'), 'package:it', ...flags],
      {
        cwd,
        encoding: 'utf8',
        env: { ...env, npm_execpath: npm }
      }
    )
    return { status: ran.status, output: ran.stdout + ran.stderr }
  }

  it('runs the packaging script with the number and commit, then says how to push the tag', () => {
    const { cwd } = computer()
    commit(cwd, 'package.json', '{ "version": "2.0.0" }')
    git(cwd, 'push', '--quiet', 'origin', 'main')
    const { status, output } = runScript(cwd)
    expect(output).toContain(`run package:it -- 2.0.0.d1 ${git(cwd, 'rev-parse', '--short', 'HEAD')}`)
    expect(output).toContain('git push origin v2.0.0.d1')
    expect(status).toBe(0)
  })

  it('passes the flags after the script name on to the packaging script, as they are', () => {
    const { cwd } = computer()
    commit(cwd, 'package.json', '{ "version": "2.0.0" }')
    git(cwd, 'push', '--quiet', 'origin', 'main')
    const { status, output } = runScript(cwd, 0, ['-c.mac.target=dmg', '--arm64'])
    expect(output).toContain('run package:it -- -c.mac.target=dmg --arm64 2.0.0.d1')
    expect(status).toBe(0)
  })

  // Stand-ins for the packaging, hdiutil, codesign and the app itself, so nothing is built, signed or launched for real.
  describe.skipIf(process.platform !== 'darwin')('a Mac dev build', () => {
    /** Runs a numbered Mac build whose installer check exits with `hdiutil`, and whose app writes its database unless told not to. */
    function macBuild(options: { hdiutil?: number; startsUp?: boolean; ci?: boolean } = {}) {
      const { cwd } = computer()
      commit(cwd, 'package.json', '{ "version": "2.0.0" }')
      git(cwd, 'push', '--quiet', 'origin', 'main')
      const tools = temporary()
      const executable = (file: string, body: string): void =>
        writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
      executable(join(tools, 'hdiutil'), `exit ${options.hdiutil ?? 0}`)
      executable(join(tools, 'codesign'), 'exit 0')
      const app = `release/mac${process.arch === 'arm64' ? '-arm64' : ''}/WingLog.app`
      const start =
        options.startsUp === false
          ? 'exit 0'
          : '[ -z "$ELECTRON_RUN_AS_NODE" ] && touch "${1#--user-data-dir=}/winglog.db"'
      const npm = join(tools, 'npm-stand-in.cjs')
      writeFileSync(
        npm,
        `const fs = require('node:fs');
        fs.mkdirSync('${app}/Contents/MacOS', { recursive: true });
        fs.writeFileSync('${app}/Contents/MacOS/WingLog', ${JSON.stringify(`#!/bin/sh\n${start}\n`)}, { mode: 0o755 });
        fs.writeFileSync('release/WingLog-Dev-2.0.0.d1-mac-${process.arch}.dmg', '')`
      )
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        npm_execpath: npm,
        PATH: `${tools}:${process.env.PATH}`,
        ELECTRON_RUN_AS_NODE: '1'
      }
      delete env.CI
      if (options.ci) env.CI = 'true'
      const script = resolve('scripts/dev-build-number.mjs')
      const ran = spawnSync(process.execPath, [script, 'package:mac:dev:numbered'], {
        cwd,
        encoding: 'utf8',
        env
      })
      return {
        status: ran.status,
        output: ran.stdout + ran.stderr,
        tags: git(cwd, 'tag'),
        appKept: existsSync(join(cwd, app))
      }
    }

    it('checks the installer and the app, numbers the build, then removes the unpacked app', () => {
      const result = macBuild()
      expect(result.output).toContain('git push origin v2.0.0.d1')
      expect(result).toMatchObject({ status: 0, tags: 'v2.0.0.d1', appKept: false })
    })

    it.each([
      ['the installer is damaged', { hdiutil: 1 }],
      ['the app does not start properly', { startsUp: false }]
    ])('gives no number and keeps the app when %s', (_, options) => {
      const result = macBuild(options)
      expect(result.output).toContain('Dev build 2.0.0.d1 failed its checks, so it is not numbered')
      expect(result).toMatchObject({ status: 1, tags: '', appKept: true })
    })

    it('leaves the app alone in CI', () => {
      expect(macBuild({ ci: true })).toMatchObject({ status: 0, tags: 'v2.0.0.d1', appKept: true })
    })
  })

  it('fails, running nothing, on a commit that is not on origin', () => {
    const { cwd } = computer()
    commit(cwd, 'package.json', '{ "version": "2.0.0" }')
    const { status, output } = runScript(cwd)
    expect(status).toBe(1)
    expect(output).toContain('on origin')
    expect(output).not.toContain('package:it')
  })

  it('tags a pushed commit d1, gives it the same number again, and the next commit d2', () => {
    const { cwd } = computer()
    expect(build(cwd)).toBe('2.0.0.d1')
    expect(build(cwd)).toBe('2.0.0.d1')
    commit(cwd, 'two')
    git(cwd, 'push', '--quiet', 'origin', 'main')
    expect(build(cwd)).toBe('2.0.0.d2')
    expect(git(cwd, 'tag', '--list')).toBe('v2.0.0.d1\nv2.0.0.d2')
  })

  it('does not push the tag', () => {
    const { origin, cwd } = computer()
    build(cwd)
    expect(git(origin, 'tag', '--list')).toBe('')
  })

  it('tags the commit that was built, not one checked out since', () => {
    const { cwd } = computer()
    const number = numberHead(cwd, '2.0.0')
    commit(cwd, 'two')
    tagBuild(cwd, number)
    expect(git(cwd, 'rev-parse', 'v2.0.0.d1')).toBe(number.sha)
  })

  it('leaves no tag when packaging fails, and passes its exit code on', () => {
    const { cwd } = computer()
    commit(cwd, 'package.json', '{ "version": "2.0.0" }')
    git(cwd, 'push', '--quiet', 'origin', 'main')
    const { status, output } = runScript(cwd, 3)
    expect(status).toBe(3)
    expect(output).not.toContain('git push origin')
    expect(git(cwd, 'tag', '--list')).toBe('')
  })

  it('gives the second computer the pushed number for the same commit, and the next one for a newer commit', () => {
    const pc = computer()
    const mac = computer(pc.origin)
    build(pc.cwd)
    git(pc.cwd, 'push', '--quiet', 'origin', 'v2.0.0.d1')
    expect(build(mac.cwd)).toBe('2.0.0.d1')
    commit(mac.cwd, 'two')
    git(mac.cwd, 'push', '--quiet', 'origin', 'main')
    expect(build(mac.cwd)).toBe('2.0.0.d2')
  })

  it('says what to do when both computers gave one number to different commits', () => {
    const pc = computer()
    const mac = computer(pc.origin)
    build(pc.cwd) // Not pushed, so the Mac does not know d1 is taken.
    commit(mac.cwd, 'two')
    git(mac.cwd, 'push', '--quiet', 'origin', 'main')
    build(mac.cwd)
    git(mac.cwd, 'push', '--quiet', 'origin', 'v2.0.0.d1')
    expect(() => numberHead(pc.cwd, '2.0.0')).toThrow(/git tag -d/)
    git(pc.cwd, 'tag', '-d', 'v2.0.0.d1')
    expect(numberHead(pc.cwd, '2.0.0').label).toBe('2.0.0.d2')
  })

  it('refuses a tree with a change or a new file, naming it, and tags nothing', () => {
    const { cwd } = computer()
    writeFileSync(join(cwd, 'new-file'), 'x')
    expect(() => numberHead(cwd, '2.0.0')).toThrow(/clean tree[\s\S]*new-file/)
    rmSync(join(cwd, 'new-file'))
    writeFileSync(join(cwd, 'one'), 'changed')
    expect(() => numberHead(cwd, '2.0.0')).toThrow(/clean tree/)
    expect(git(cwd, 'tag', '--list')).toBe('')
  })

  it('refuses a commit that is not on origin, and tags nothing', () => {
    const { cwd } = computer()
    commit(cwd, 'two')
    expect(() => numberHead(cwd, '2.0.0')).toThrow(/on origin/)
    expect(git(cwd, 'tag', '--list')).toBe('')
  })
})
