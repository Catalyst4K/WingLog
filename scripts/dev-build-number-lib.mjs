/**
 * A dev build's number (winglog-backend's docs/plans/dev-build-numbers.md, step 1): it comes from a git tag `v<version>.d<n>` on the commit
 * built, so the PC and the Mac give one commit one number. Tags here; never pushes.
 */
import { execFileSync } from 'node:child_process'

/**
 * @param {string} version The version in package.json, such as `2.0.0`.
 * @param {string[]} allTags Every tag in the repo.
 * @param {string[]} headTags The tags on the commit being built.
 * @returns {{ label: string, tag: string, isNew: boolean }} The label such as `2.0.0.d3`, its tag, and whether the tag has yet to be made.
 */
export function devBuildNumber(version, allTags, headTags) {
  const pattern = new RegExp(`^v${version.replaceAll('.', '\\.')}\\.d([1-9]\\d*)$`)
  const numbers = (tags) => tags.flatMap((tag) => pattern.exec(tag)?.[1] ?? []).map(Number)
  const onHead = numbers(headTags)
  const n = onHead.length ? Math.max(...onHead) : Math.max(0, ...numbers(allTags)) + 1
  const label = `${version}.d${n}`
  return { label, tag: `v${label}`, isNew: onHead.length === 0 }
}

/**
 * Numbers the commit checked out, tagging it when it has no number yet. Refuses a commit the other computer could not see.
 *
 * @param {string} cwd The repo.
 * @param {string} version The version in package.json.
 * @returns {{ label: string, tag: string, commit: string }} The build's label, its tag and the short commit.
 * @throws {Error} When the tree has changes, the commit is not on origin, or git fails.
 */
export function numberHead(cwd, version) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trimEnd()
  const lines = (text) => text.split('\n').filter(Boolean)

  const changes = git('status', '--porcelain')
  if (changes) {
    throw new Error(`A dev build is numbered from a clean tree. Commit or remove these first:\n${changes}`)
  }
  // The other computer's tags and pushes. No --prune: with --tags it would delete tags made here and not yet pushed.
  git('fetch', '--quiet', '--tags', 'origin')
  const onOrigin = lines(git('branch', '-r', '--contains', 'HEAD')).some((branch) =>
    branch.trim().startsWith('origin/')
  )
  if (!onOrigin) {
    throw new Error('A dev build is numbered from a commit that is on origin. Push this one first.')
  }

  const { label, tag, isNew } = devBuildNumber(
    version,
    lines(git('tag', '--list')),
    lines(git('tag', '--points-at', 'HEAD'))
  )
  if (isNew) git('tag', tag)
  return { label, tag, commit: git('rev-parse', '--short', 'HEAD') }
}
