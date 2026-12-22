/**
 * Keeps remote pages out of the app's window. The map's credits are links that ask for a new window, and their addresses come from the
 * tile server: an https one opens in the person's browser, nothing else opens, and the window never leaves the app's own page.
 */
import { isAbsolute, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WebContents, WebRequest } from 'electron'
import { logger } from '../logging/logger'

/**
 * @param contents The window's contents.
 * @param openExternal Opens an address in the browser (`shell.openExternal`).
 */
export function keepWindowLocal(
  contents: Pick<WebContents, 'setWindowOpenHandler' | 'on' | 'getURL'>,
  openExternal: (url: string) => Promise<void>
): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      openExternal(url).catch((error: unknown) => logger.warn('could not open a link:', error))
    }
    return { action: 'deny' }
  })
  // A reload asks for the address already shown, and is left alone.
  contents.on('will-navigate', (event, url) => {
    if (url !== contents.getURL()) event.preventDefault()
  })
}

/**
 * @param address A `file:` address the window asks for.
 * @param root The app's own folder.
 * @returns True when it is a file of the app's, on this computer.
 */
export function isOwnFile(address: string, root: string): boolean {
  try {
    const url = new URL(address)
    // A host names another computer's share, which Windows would sign in to.
    if (url.host !== '') return false
    const inside = relative(root, fileURLToPath(url))
    return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside)
  } catch {
    return false
  }
}

/**
 * Cancels every `file:` request outside the app's own folder. The packaged window is itself a `file:` page, so its content policy's
 * `'self'` lets in any file there is, and a picture's address can come from another computer.
 *
 * @param webRequest The window's session's request hooks.
 * @param root The app's own folder.
 */
export function loadOwnFilesOnly(webRequest: Pick<WebRequest, 'onBeforeRequest'>, root: string): void {
  webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (details, done) =>
    done({ cancel: !isOwnFile(details.url, root) })
  )
}
