import { describe, expect, it } from 'vitest'
import { hasGoneQuiet } from './lan-client'

describe('hasGoneQuiet', () => {
  const client = (alive: boolean, queuedAtPing: number, bufferedAmount: number) => ({
    alive,
    queuedAtPing,
    socket: { bufferedAmount }
  })

  it('keeps a device that answered the last ping', () => {
    expect(hasGoneQuiet(client(true, 0, 0))).toBe(false)
  })

  it('keeps one still taking a long send: its pong waits behind the data, on a slow link', () => {
    expect(hasGoneQuiet(client(false, 3_000_000, 1_200_000))).toBe(false)
  })

  it('drops one that answered nothing and took nothing', () => {
    expect(hasGoneQuiet(client(false, 0, 0))).toBe(true)
    expect(hasGoneQuiet(client(false, 3_000_000, 3_000_000))).toBe(true)
    // A dead link only fills up, as the heartbeats pile on.
    expect(hasGoneQuiet(client(false, 3_000_000, 3_000_040))).toBe(true)
  })
})
