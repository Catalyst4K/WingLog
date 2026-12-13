/** The types of `dev-build-number-lib.mjs`, which is plain Node so the packaging scripts can run it. */

export function devBuildNumber(
  version: string,
  allTags: string[],
  headTags: string[]
): { label: string; tag: string; isNew: boolean }

export function numberHead(
  cwd: string,
  version: string
): { label: string; tag: string; isNew: boolean; commit: string; sha: string }

export function tagBuild(cwd: string, build: { tag: string; isNew: boolean; sha: string }): void
