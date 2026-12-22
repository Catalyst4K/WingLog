/**
 * The sim's telemetry, kept outside React state. It arrives every second: held in the app's state it drew the open page again each time
 * (with a large logbook, a good part of every second), so only what reads it here is drawn again, and only when what it reads changes.
 */
import { useSyncExternalStore } from 'react'
import type { SimTelemetry } from '@shared/ipc'

export interface TelemetryStore {
  get(): SimTelemetry | null
  set(telemetry: SimTelemetry | null): void
  subscribe(listener: () => void): () => void
}

/**
 * @returns An empty store.
 */
export function createTelemetryStore(): TelemetryStore {
  let latest: SimTelemetry | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => latest,
    set: (telemetry) => {
      latest = telemetry
      for (const listener of listeners) listener()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

/**
 * @param store The telemetry.
 * @returns The latest sample (null while not connected), drawing the caller again with each one.
 */
export function useTelemetry(store: TelemetryStore): SimTelemetry | null {
  return useSyncExternalStore(store.subscribe, store.get)
}

/**
 * @param store The telemetry.
 * @returns Whether the aircraft is in the air, drawing the caller again only when that changes.
 */
export function useAirborne(store: TelemetryStore): boolean {
  return useSyncExternalStore(store.subscribe, () => {
    const telemetry = store.get()
    return telemetry !== null && !telemetry.onGround
  })
}
