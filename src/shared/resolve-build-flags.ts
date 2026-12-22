/**
 * Decides the build-time flags that electron.vite.config.ts injects. Pulled out of the config
 * so a test can prove which kinds of build get cloud sync: `electron-vite dev` and the dev
 * build (`package:win:dev`) have it, a release or packaged build never does unless a private
 * build opts in with WINGLOG_CLOUD_SYNC=1 (docs: winglog-backend decisions.md,
 * "cloud sync is a parallel dev-build track"). Multi-device (winglog-backend's docs/plans/multi-device.md) is in every build, release
 * ones included, from 2.0 (2026-12-22); WINGLOG_MULTI_DEVICE=0 makes a build without it.
 */
export interface BuildFlags {
  cloudSyncEnabled: boolean
  multiDeviceEnabled: boolean
  devBuild: boolean
  /** A numbered dev build's label, such as `2.0.0.d3`, and its short commit; null in every other build. */
  buildLabel: string | null
  buildCommit: string | null
}

/**
 * Maps the electron-vite command and the environment to the flags the build injects.
 * @param command - `serve` for `electron-vite dev`, `build` for every build.
 * @param env - the environment variables of the build process.
 * @returns the flags to inject.
 */
export function resolveBuildFlags(
  command: 'serve' | 'build',
  env: Record<string, string | undefined>
): BuildFlags {
  const devBuild = env.WINGLOG_DEV_BUILD === '1'
  return {
    devBuild,
    // Set by scripts/dev-build-number.mjs. A release build takes neither, whatever its environment holds.
    buildLabel: (devBuild && env.WINGLOG_BUILD_LABEL) || null,
    buildCommit: (devBuild && env.WINGLOG_BUILD_COMMIT) || null,
    cloudSyncEnabled: command === 'serve' || devBuild || env.WINGLOG_CLOUD_SYNC === '1',
    multiDeviceEnabled: env.WINGLOG_MULTI_DEVICE !== '0'
  }
}
