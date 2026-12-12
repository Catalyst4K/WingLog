/** The pairing code a scanned QR code carries in the page's address: `http://192.168.1.136:8765/#code=482913`. */

import type { LanConnection } from '@shared/lan-connection'

/**
 * @param hash The page address's fragment, such as `#code=482913`.
 * @returns The six-digit code, or null when there is not exactly one in the fragment.
 */
export function codeFromHash(hash: string): string | null {
  const match = /^#code=(\d{6})$/.exec(hash)
  return match ? match[1] : null
}

/**
 * Uses the code in the page's address, once, and takes it out of the address bar.
 *
 * @param page The page's address and history.
 * @param link The link to the PC.
 */
export function takeScannedCode(
  page: { location: Pick<Location, 'hash' | 'pathname' | 'search'>; history: Pick<History, 'replaceState'> },
  link: Pick<LanConnection, 'offerCode'>
): void {
  const code = codeFromHash(page.location.hash)
  if (!code) return
  page.history.replaceState(null, '', page.location.pathname + page.location.search)
  link.offerCode(code)
}
