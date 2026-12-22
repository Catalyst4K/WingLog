/** The locale every date and number is written in: the app's language, in the computer's own form of it where it has one. */

import i18n from 'i18next'
import { dateLanguage } from './schedule/schedule-format'

/** @returns A language tag for `Intl`, such as "en-GB" or "de". */
export function appLocale(): string {
  return dateLanguage(i18n.language ?? 'en')
}

/**
 * @param value A number.
 * @param digits How many decimals it is written with; whole when left out.
 * @returns It in the app's language, with its thousands separated.
 */
export function formatNumber(value: number, digits = 0): string {
  // A value that rounds to nothing is written "0.0", never "-0.0".
  const shown = Math.abs(value) < 0.5 / 10 ** digits ? 0 : value
  return shown.toLocaleString(appLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
