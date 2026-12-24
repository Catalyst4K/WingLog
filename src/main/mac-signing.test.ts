/**
 * Pins how the Mac build is signed (electron-builder.yml, its entitlements, CI's override).
 *
 * Reads the files as text, so no YAML or plist parser is needed.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n')

const ENTITLEMENTS = 'build/entitlements.mac.plist'
/** The `mac:` block: every indented, blank or comment line after the key. */
const mac = /^mac:\n((?:(?:[ \t#].*)?\n)*)/m.exec(read('electron-builder.yml'))?.[1] ?? ''

describe('Mac signing', () => {
  it('signs with a Developer ID team under the hardened runtime', () => {
    expect(mac).toMatch(/^ {2}identity: .+ \([A-Z0-9]{10}\)$/m)
    expect(mac).toMatch(/^ {2}hardenedRuntime: true$/m)
  })

  it('gives the app and its helpers the same entitlements file', () => {
    expect(mac).toContain(`\n  entitlements: ${ENTITLEMENTS}\n`)
    expect(mac).toContain(`\n  entitlementsInherit: ${ENTITLEMENTS}\n`)
  })

  it('asks for no entitlement beyond JIT', () => {
    const keys = [...read(ENTITLEMENTS).matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1])
    expect(keys).toEqual(['com.apple.security.cs.allow-jit'])
  })

  // The in-app update on a Mac installs from the .zip and picks it by processor; with only a .dmg it fails (mac-auto-update.md).
  it('builds a zip for both processors, which the in-app update installs from', () => {
    expect(mac).toMatch(/^ {4}- target: zip\n {6}arch:\n {8}- x64\n {8}- arm64$/m)
  })

  it('turns signing off in CI, which has no certificate', () => {
    expect(read('.github/workflows/package.yml')).toMatch(
      /run: npx electron-builder --mac .*-c\.mac\.identity=null$/m
    )
  })

  it('fails a package script, rather than building unsigned, when the certificate is missing', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
    // package:mac:dev numbers the build (scripts/dev-build-number.mjs), then runs the script that packages it.
    for (const name of ['package:mac', 'package:mac:dev:numbered']) {
      expect(scripts[name]).toContain(' -c.mac.forceCodeSigning=true')
    }
    // In the config it would break CI, which sets the identity to null.
    expect(mac).not.toMatch(/^ {2}forceCodeSigning:/m)
  })

  it('builds the manual the package needs, and keeps the dev build name from the shell', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
    expect(scripts['package:mac']).toMatch(/^npm run manual:build && /)
    expect(scripts['package:mac:dev']).toBe('node scripts/dev-build-number.mjs package:mac:dev:numbered')
    expect(scripts['package:mac:dev:numbered']).toMatch(
      /^npm run manual:build && cross-env WINGLOG_DEV_BUILD=1 /
    )
    // Single quotes: in double quotes a Mac's shell would empty ${productName} and the rest.
    expect(scripts['package:mac:dev:numbered']).toContain(
      "'-c.mac.artifactName=${productName}-Dev-${env.WINGLOG_BUILD_LABEL}-mac-${arch}.${ext}'"
    )
  })
})
