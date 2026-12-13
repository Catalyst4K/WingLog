import { describe, expect, it } from 'vitest'
import {
  MAX_SOCKETS,
  MAX_UNAUTHENTICATED_PER_ADDRESS,
  slotsRefusal,
  TWIN_RESERVE_SOCKETS
} from './lan-upgrade'

const socket = (address: string, deviceId: number | null = null, headerTokenHash: string | null = null) => ({
  deviceId,
  address,
  headerTokenHash
})

describe('slotsRefusal', () => {
  it('lets anyone in when there is room', () => {
    expect(slotsRefusal([], false, 'a')).toBeNull()
    expect(slotsRefusal([], true, 'a')).toBeNull()
  })

  it('refuses a stranger at the cap but lets a twin use the reserve, up to its own cap', () => {
    const full = Array.from({ length: MAX_SOCKETS }, (_, i) => socket('b', i + 1))
    expect(slotsRefusal(full, false, 'a')).toBe('503 Service Unavailable')
    expect(slotsRefusal(full, true, 'a')).toBeNull()
    const reserve = [...full, ...Array.from({ length: TWIN_RESERVE_SOCKETS }, () => socket('c', 9, 'h'))]
    expect(slotsRefusal(reserve, true, 'a')).toBe('503 Service Unavailable')
  })

  it('counts sockets from one address that have not said who they are, but not ones that came with a twin token', () => {
    const unpaired = Array.from({ length: MAX_UNAUTHENTICATED_PER_ADDRESS }, () => socket('a'))
    expect(slotsRefusal(unpaired, false, 'a')).toBe('429 Too Many Requests')
    expect(slotsRefusal(unpaired, false, 'other')).toBeNull()
    const twins = Array.from({ length: MAX_UNAUTHENTICATED_PER_ADDRESS }, () => socket('a', null, 'hash'))
    expect(slotsRefusal(twins, false, 'a')).toBeNull()
  })
})
