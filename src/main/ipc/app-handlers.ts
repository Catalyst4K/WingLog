/**
 * App IPC: the version, the GitHub and manual links, renderer error logging, and the update check. The update channels are
 * queries of the UpdateService (coding-standards.md §9); the links open outside the app.
 */
import { app, shell, type IpcMain } from 'electron'
import { IpcChannels, type AppVersion } from '@shared/ipc'
import type { UpdateService } from '../updates/update-check'
import { manualPath } from '../manual-path'
import { existsSync } from 'node:fs'
import { logger } from '../logging/logger'
import { RendererInfoLog } from '../logging/renderer-info-log'

/** What the build flags say about this build. */
export interface BuildInfo {
  devBuild: boolean
  label: string | null
  commit: string | null
}

/**
 * @param version `app.getVersion()`: the plain version, which the update check and the User-Agents keep.
 * @param build The build's flags.
 * @returns What About shows: a numbered dev build's label and commit, `-dev` for an unnumbered one, else the plain version.
 */
export function shownVersion(version: string, build: BuildInfo): AppVersion {
  if (!build.devBuild) return { version, commit: null }
  return { version: build.label ?? `${version}-dev`, commit: build.commit }
}

/** The longest renderer context or message written to main.log, in characters. */
const MAX_RENDERER_LOG_CHARS = 2_000

/**
 * Cuts a renderer string to length and puts it on one line, so it can't add log lines of its own.
 *
 * @param text The renderer's text.
 * @returns At most MAX_RENDERER_LOG_CHARS characters, with every control character (line breaks, NEL, tabs, escapes) and the Unicode line and paragraph separators replaced by a space.
 */
function oneLine(text: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is being removed
  return text.slice(0, MAX_RENDERER_LOG_CHARS).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
}

/**
 * Registers the app channels.
 *
 * @param ipcMain Electron's IPC.
 * @param deps The update service, and the build's flags (left out except in tests).
 */
export function registerAppHandlers(
  ipcMain: IpcMain,
  {
    updateService,
    build = {
      devBuild: __WINGLOG_DEV_BUILD__,
      label: __WINGLOG_BUILD_LABEL__,
      commit: __WINGLOG_BUILD_COMMIT__
    }
  }: { updateService: UpdateService; build?: BuildInfo }
): void {
  // The dev build's number is shown in About and quoted in bug reports only; the update check compares the plain version.
  ipcMain.handle(IpcChannels.appGetVersion, () => shownVersion(app.getVersion(), build))

  ipcMain.handle(IpcChannels.appOpenGithub, () => shell.openExternal('https://github.com/Catalyst4K/WingLog'))

  // The PDF manual: a fixed path inside the app's own resources, never one from the renderer.
  ipcMain.handle(IpcChannels.appOpenManual, async () => {
    const manual = manualPath(app.isPackaged, process.resourcesPath, app.getAppPath())
    if (!existsSync(manual)) return false
    return (await shell.openPath(manual)) === ''
  })

  // A renderer failure, to main.log. Strings only, cut to length and on one line: the renderer
  // isn't trusted, and its text can carry third-party text that would otherwise forge log lines.
  ipcMain.handle(IpcChannels.appLogRendererError, (_event, context: unknown, message: unknown) => {
    if (typeof context !== 'string' || typeof message !== 'string') return
    logger.warn(`[renderer] ${oneLine(context)}: ${oneLine(message)}`)
  })

  // What a screen decided and nobody saw (the ATC clearance prompt), at info level under a tag main checks: renderer text is data, so it is
  // cut to one line, and the rate is capped so a loop in a screen cannot fill the log.
  const rendererInfo = new RendererInfoLog((line) => logger.info(line), Date.now)
  ipcMain.handle(IpcChannels.appLogRendererInfo, (_event, tag: unknown, message: unknown) => {
    if (typeof message === 'string') rendererInfo.write(tag, oneLine(message))
  })

  ipcMain.handle(IpcChannels.updatesGetStatus, () => updateService.getStatus())

  ipcMain.handle(IpcChannels.updatesCheckNow, () => updateService.checkNow())

  ipcMain.handle(IpcChannels.updatesSkipVersion, (_event, version: unknown) =>
    updateService.skipVersion(version)
  )

  ipcMain.handle(IpcChannels.updatesOpenRelease, async () => {
    const url = updateService.releaseUrl()
    if (url) await shell.openExternal(url)
  })

  // The in-app update: main decides what is downloaded (the version the check found) and
  // whether it may install (never during a flight); the renderer only asks.
  ipcMain.handle(IpcChannels.updatesDownload, () => updateService.startDownload())

  ipcMain.handle(IpcChannels.updatesInstall, () => updateService.restartToUpdate())
}
