/**
 * Numbers a dev build and runs its packaging script: `node scripts/dev-build-number.mjs <npm script> [flags]`, the flags going on to
 * that script (`npm run package:mac:dev -- -c.mac.target=dmg --arm64` reaches electron-builder). The label and short commit go to the
 * build in WINGLOG_BUILD_LABEL and WINGLOG_BUILD_COMMIT, which electron.vite.config.ts and the installer's file name read.
 */
import { spawnSync } from 'node:child_process'
import console from 'node:console'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { removeMacDevApps, verifyMacDevApps } from './mac-dev-cleanup.mjs'
import { numberHead, tagBuild } from './dev-build-number-lib.mjs'

/**
 * Numbers the build, runs the npm script that packages it, then tags the commit and says how to push the tag. A Mac dev build made on a
 * computer (not in CI) is checked before it is tagged, and its unpacked app removed after.
 *
 * @returns {number} The exit code.
 */
function main() {
  const [script, ...flags] = process.argv.slice(2)
  const npm = process.env.npm_execpath
  if (!script || !npm) {
    console.error('Run this through npm: npm run package:win:dev (or package:mac:dev).')
    return 1
  }
  let build
  try {
    build = numberHead(process.cwd(), JSON.parse(readFileSync('package.json', 'utf8')).version)
  } catch (error) {
    console.error(error.message)
    return 1
  }
  console.log(`Dev build ${build.label} (${build.commit})`)
  const env = { ...process.env, WINGLOG_BUILD_LABEL: build.label, WINGLOG_BUILD_COMMIT: build.commit }
  const started = Date.now()
  const status =
    spawnSync(process.execPath, [npm, 'run', script, '--', ...flags], { stdio: 'inherit', env }).status ?? 1
  if (status !== 0) return status
  const checksMacApps =
    script === 'package:mac:dev:numbered' && process.platform === 'darwin' && !process.env.CI
  let verified = []
  try {
    if (checksMacApps) verified = verifyMacDevApps(build.label, started)
  } catch (error) {
    console.error(`\nDev build ${build.label} failed its checks, so it is not numbered: ${error.message}`)
    console.error('What it built is still in release/.')
    return 1
  }
  tagBuild(process.cwd(), build)
  try {
    removeMacDevApps(verified)
  } catch (error) {
    console.warn(`The build is good, but its unpacked app could not be removed: ${error.message}`)
  }
  console.log(`\nDev build ${build.label} is built. Push its number:\n  git push origin ${build.tag}`)
  return 0
}

process.exit(main())
