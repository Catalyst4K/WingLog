/**
 * The stands lookup a paired device gets. The PC may have to open a sim connection to answer one for an airport it has not got, so what
 * devices ask is done one airport at a time, and an airport that gave nothing is left alone for a while.
 */

/** How long an airport that gave nothing is not asked of the sim again. */
export const NO_STANDS_RETRY_MS = 3 * 60_000

/**
 * @param navdata The PC's stands, and whether it already has an airport's.
 * @param navdata.getStands Reads an airport's stands, fetching them when there are none.
 * @param navdata.hasStands Whether the airport's stands are already stored, so reading them asks nothing of the sim.
 * @param now The time, in milliseconds.
 * @returns The lookup to give devices.
 */
export function standsForDevices<T>(
  navdata: { getStands(icao: string): Promise<T[]>; hasStands(icao: string): boolean },
  now: () => number
): (icao: string) => Promise<T[]> {
  const asking = new Map<string, Promise<T[]>>()
  const emptyUntil = new Map<string, number>()
  let queue: Promise<unknown> = Promise.resolve()

  return (icao) => {
    // Stored since (the shown flight's fetch, say): read it, whatever was remembered.
    if (navdata.hasStands(icao)) return navdata.getStands(icao)
    if ((emptyUntil.get(icao) ?? 0) > now()) return Promise.resolve([])
    const already = asking.get(icao)
    if (already) return already
    const answer = queue
      .then(() => navdata.getStands(icao))
      .then((stands) => {
        if (stands.length === 0) emptyUntil.set(icao, now() + NO_STANDS_RETRY_MS)
        return stands
      })
      .finally(() => asking.delete(icao))
    queue = answer.catch(() => undefined)
    asking.set(icao, answer)
    return answer
  }
}
