import { describe, expect, it, vi } from 'vitest'
import { NO_STANDS_RETRY_MS, standsForDevices } from './stands-for-devices'

/** A provider whose fetches are answered by hand. */
function provider() {
  const asked: { icao: string; answer: (stands: string[]) => void }[] = []
  const stored = new Set<string>()
  const getStands = vi.fn((icao: string) => new Promise<string[]>((answer) => asked.push({ icao, answer })))
  return { asked, stored, getStands, hasTaxiNetwork: (icao: string) => stored.has(icao) }
}

describe('standsForDevices (security audit v2.0, A4)', () => {
  it('fetches one airport at a time, and joins asks for the same one', async () => {
    const navdata = provider()
    const stands = standsForDevices(navdata, () => 0)
    const first = stands('EGLL')
    const again = stands('EGLL')
    const other = stands('EGKK')
    await vi.waitFor(() => expect(navdata.asked).toHaveLength(1))
    navdata.asked[0].answer(['A1'])
    expect(await first).toEqual(['A1'])
    expect(await again).toEqual(['A1'])
    await vi.waitFor(() => expect(navdata.asked).toHaveLength(2))
    navdata.asked[1].answer(['B2'])
    expect(await other).toEqual(['B2'])
    expect(navdata.getStands).toHaveBeenCalledTimes(2)
  })

  it('leaves an airport that gave nothing alone for a while, unless it has been stored since', async () => {
    let now = 0
    const navdata = provider()
    const stands = standsForDevices(navdata, () => now)
    const first = stands('ZZZZ')
    await vi.waitFor(() => expect(navdata.asked).toHaveLength(1))
    navdata.asked[0].answer([])
    await first
    expect(await stands('ZZZZ')).toEqual([])
    expect(navdata.getStands).toHaveBeenCalledTimes(1)

    now = NO_STANDS_RETRY_MS
    void stands('ZZZZ')
    await vi.waitFor(() => expect(navdata.getStands).toHaveBeenCalledTimes(2))
    navdata.asked[1].answer([])

    navdata.stored.add('ZZZZ')
    void stands('ZZZZ')
    await vi.waitFor(() => expect(navdata.getStands).toHaveBeenCalledTimes(3))
  })

  it('carries on after a fetch that failed', async () => {
    const getStands = vi.fn().mockRejectedValueOnce(new Error('no sim')).mockResolvedValue(['A1'])
    const stands = standsForDevices({ getStands, hasTaxiNetwork: () => false }, () => 0)
    await expect(stands('EGLL')).rejects.toThrow('no sim')
    expect(await stands('EGKK')).toEqual(['A1'])
  })
})
