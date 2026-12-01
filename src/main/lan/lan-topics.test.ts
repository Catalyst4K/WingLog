import { describe, expect, it } from 'vitest'
import { CLEARABLE_TOPICS, type LiveSnapshot } from '@shared/live'
import { LAN_TOPICS, lanTopicsOf } from './lan-topics'

describe('lanTopicsOf', () => {
  it('keeps the topics a device is sent and drops the others', () => {
    const snapshot = {
      simConnectionStatus: { connected: true },
      settingsChanged: { x: 1 }
    } as unknown as LiveSnapshot
    const topics = lanTopicsOf(snapshot)
    expect(LAN_TOPICS).toContain('simConnectionStatus')
    expect(topics.simConnectionStatus).toEqual({ connected: true })
    expect(topics).not.toHaveProperty('settingsChanged')
  })

  it('sends an explicit null for every topic that can be cleared and has not been published, so a reconnecting computer drops what it held', () => {
    const topics = lanTopicsOf({}) as Record<string, unknown>
    expect(Object.keys(topics).sort()).toEqual([...CLEARABLE_TOPICS].sort())
    expect(Object.values(topics).every((value) => value === null)).toBe(true)
    expect(topics).not.toHaveProperty('simTelemetry')
  })

  it('sends what the hub holds for a clearable topic, a null the host published too', () => {
    const topics = lanTopicsOf({
      gsxRoutine: null,
      taxiRoute: { kind: 'exact', points: [] }
    } as unknown as LiveSnapshot)
    expect(topics.gsxRoutine).toBeNull()
    expect(topics.taxiRoute).toEqual({ kind: 'exact', points: [] })
  })

  it('knows every topic typed with null in shared/live.ts, and the phone is sent each of them', () => {
    expect([...CLEARABLE_TOPICS].sort()).toEqual([
      'beyondAtcArrival',
      'gsxRemoteGate',
      'gsxRemotePrompt',
      'gsxRoutine',
      'plannedRoute',
      'procedureSelection',
      'taxiRoute'
    ])
    for (const topic of CLEARABLE_TOPICS) expect(LAN_TOPICS).toContain(topic)
  })
})
