/**
 * A dev build's number (DevVault Projects/WingLog/plans/dev-build-numbers.md, step 1): it comes from a git tag `v<version>.d<n>` on the
 * commit built, so the PC and the Mac give one commit one number. Tags here; never pushes.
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
 * @param {string} cwd The repo.
 * @param {string[]} args A git command.
 * @returns {string} What it printed; git's own complaint goes to the terminal.
 */
function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trimEnd()
}

/**
 * Gets the other computer's tags and pushes. No --prune: with --tags it would delete tags made here and not yet pushed.
 *
 * @param {string} cwd The repo.
 * @throws {Error} When the fetch fails, a number given twice included.
 */
function fetchOrigin(cwd) {
  try {
    git(cwd, 'fetch', '--tags', 'origin')
  } catch {
    throw new Error(
      'Could not fetch from origin (git says why above). "would clobber existing tag" means this computer and the other gave one number ' +
        'to different commits: delete the tag here (git tag -d <tag>) and build again.'
    )
  }
}

/**
 * Works out the number of the commit checked out. Refuses a commit the other computer could not see. Makes no tag: see tagBuild.
 *
 * @param {string} cwd The repo.
 * @param {string} version The version in package.json.
 * @returns {{ label: string, tag: string, isNew: boolean, commit: string, sha: string }} The build's label and tag, whether the tag has yet
 *   to be made, and the commit, short and whole.
 * @throws {Error} When the tree has changes, the commit is not on origin, or git fails.
 */
export function numberHead(cwd, version) {
  const lines = (text) => text.split('\n').filter(Boolean)

  const changes = git(cwd, 'status', '--porcelain')
  if (changes) {
    throw new Error(`A dev build is numbered from a clean tree. Commit or remove these first:\n${changes}`)
  }
  fetchOrigin(cwd)
  const onOrigin = lines(git(cwd, 'branch', '-r', '--contains', 'HEAD')).some((branch) =>
    branch.trim().startsWith('origin/')
  )
  if (!onOrigin) {
    throw new Error('A dev build is numbered from a commit that is on origin. Push this one first.')
  }

  const number = devBuildNumber(
    version,
    lines(git(cwd, 'tag', '--list')),
    lines(git(cwd, 'tag', '--points-at', 'HEAD'))
  )
  return { ...number, commit: git(cwd, 'rev-parse', '--short', 'HEAD'), sha: git(cwd, 'rev-parse', 'HEAD') }
}

/**
 * Tags the commit that was built, once it has built, so a failed build leaves no number behind.
 *
 * @param {string} cwd The repo.
 * @param {{ tag: string, isNew: boolean, sha: string }} build What numberHead returned before the build: the commit then checked out is
 *   tagged, whatever is checked out now.
 */
export function tagBuild(cwd, { tag, isNew, sha }) {
  if (isNew) git(cwd, 'tag', tag, sha)
}
