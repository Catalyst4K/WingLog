/**
 * Where the second screen's page keeps its device token: this browser's local storage. An iPhone gives a Home Screen app its own storage,
 * apart from Safari's, and copies only cookies into it when the page is added (iOS 17.2 and later). So the page open in the browser also
 * writes its token to a cookie that lasts an hour, renewed each time the token is used, and the Home Screen app takes it from there the
 * first time it opens with no token of its own, then deletes it. Decided 2026-12-12: the token is never put in an address. While the cookie
 * lasts, the browser also sends it with the page's requests to the PC, which already receives the token unencrypted on every connect.
 */

import type { TokenStore } from '@shared/lan-connection'
import { isDeviceToken } from '@shared/device-token'

const TOKEN_KEY = 'winglog.lan.token'
const HANDOVER_COOKIE = 'winglog_handover'
/** How long the hand-over cookie lasts after the token was last used, seconds. */
const HANDOVER_SECONDS = 3600

/** What the store reads and writes: the page's `document` and `localStorage`, or stand-ins in tests. */
export interface TokenPlaces {
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  page: { cookie: string }
  /** True in an app opened from the Home Screen. */
  homeScreen: boolean
}

/**
 * @param view The page's window.
 * @returns True when the page was opened as an app from the Home Screen: iOS says so on `navigator`, others by the display mode.
 */
export function isHomeScreenApp(view: {
  navigator: object
  matchMedia: (query: string) => { matches: boolean }
}): boolean {
  return (
    (view.navigator as { standalone?: boolean }).standalone === true ||
    view.matchMedia('(display-mode: standalone)').matches
  )
}

/**
 * @param places Where the token can be kept.
 * @returns The token store the link uses. In a Home Screen app with no token it first takes the browser's, and the cookie is deleted.
 */
export function createTokenStore({ storage, page, homeScreen }: TokenPlaces): TokenStore {
  /**
   * Local storage may be refused (a private window): then there is nothing stored, and the pairing lasts until the page is closed.
   *
   * @returns The token in this page's own storage, or null.
   */
  const stored = (): string | null => {
    try {
      return storage().getItem(TOKEN_KEY)
    } catch {
      return null
    }
  }
  const keep = (token: string): void => {
    try {
      storage().setItem(TOKEN_KEY, token)
    } catch {
      // The pairing lasts until the page is closed.
    }
  }
  const writeCookie = (value: string, seconds: number): void => {
    try {
      page.cookie = `${HANDOVER_COOKIE}=${value}; Path=/; Max-Age=${seconds}; SameSite=Strict`
    } catch {
      // No cookies: the Home Screen app is paired with a code, as before.
    }
  }
  /** @returns The token the browser left in the cookie, or null when there is none or it is not a token. */
  const handedOver = (): string | null => {
    try {
      const value = page.cookie
        .split('; ')
        .find((pair) => pair.startsWith(`${HANDOVER_COOKIE}=`))
        ?.slice(HANDOVER_COOKIE.length + 1)
      return isDeviceToken(value) ? value : null
    } catch {
      return null
    }
  }
  /**
   * The browser's page offers its token to a Home Screen app; the app itself never writes the cookie.
   *
   * @param token The token.
   */
  const offer = (token: string): void => {
    if (!homeScreen) writeCookie(token, HANDOVER_SECONDS)
  }

  if (homeScreen) {
    const token = handedOver()
    if (token && !stored()) keep(token)
    writeCookie('', 0)
  }

  return {
    get: () => {
      const token = stored()
      if (token) offer(token)
      return token
    },
    set: (token) => {
      keep(token)
      offer(token)
    },
    clear: () => {
      try {
        storage().removeItem(TOKEN_KEY)
      } catch {
        // Nothing stored to clear.
      }
      // A token the PC refused is not handed on.
      writeCookie('', 0)
    }
  }
}
