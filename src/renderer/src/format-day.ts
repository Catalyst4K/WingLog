/** A day in the user's locale, as the lists and the aircraft page show a flight's date (boards 05 and 12: "17 Dec 2026"). */

/**
 * @param iso An ISO timestamp, or null.
 * @returns The day, or a dash when there is none.
 */
export function formatDay(iso: string | null): string {
  return iso
    ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    : '—'
}
