/** Reading the sim PC's messages off the link: they are external data here, so each kind is checked and anything else is ignored. */

import type { LiveSnapshot, LiveTopic } from '@shared/live'
import type { LanFlightSnapshot, LanServerMessage } from '@shared/ipc'
import { isDeviceToken } from '@shared/device-token'

/** Reads each kind of message from its raw fields, or null when they are not what that kind carries. */
const READERS: Record<string, (r: Record<string, unknown>) => LanServerMessage | null> = {
  // A token goes into an HTTP header on a twin's next connection: one that is not a token's shape is ignored like any malformed message (audit S5).
  paired: (r) => (isDeviceToken(r.token) ? { t: 'paired', token: r.token } : null),
  denied: () => ({ t: 'denied' }),
  hb: () => ({ t: 'hb' }),
  sync: () => ({ t: 'sync' }),
  error: (r) => ({
    t: 'error',
    message: String(r.message ?? ''),
    ...(typeof r.retryAfterMs === 'number' ? { retryAfterMs: r.retryAfterMs } : {})
  }),
  snapshot: (r) =>
    typeof r.topics === 'object' && r.topics !== null
      ? {
          t: 'snapshot',
          topics: r.topics as LiveSnapshot,
          flight: (r.flight ?? null) as LanFlightSnapshot | null
        }
      : null,
  flight: (r) => ({ t: 'flight', flight: (r.flight ?? null) as LanFlightSnapshot | null }),
  result: (r) =>
    typeof r.id === 'number'
      ? {
          t: 'result',
          id: r.id,
          data: r.data,
          ...(r.error === true ? { error: true as const } : {}),
          ...(r.busy === true ? { busy: true as const } : {}),
          ...(typeof r.retryAfterMs === 'number' ? { retryAfterMs: r.retryAfterMs } : {}),
          ...(r.refused === true ? { refused: true as const } : {}),
          ...(typeof r.reason === 'string' && r.reason.length <= 40 ? { reason: r.reason } : {})
        }
      : null,
  topic: (r) =>
    typeof r.name === 'string' ? { t: 'topic', name: r.name as LiveTopic, payload: r.payload } : null
}

/**
 * @param text A message from the PC.
 * @returns The message when it is one of the kinds the PC sends, otherwise null. Never throws.
 */
export function parseServerMessage(text: string): LanServerMessage | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const read = typeof record.t === 'string' && Object.hasOwn(READERS, record.t) ? READERS[record.t] : null
  return read ? read(record) : null
}
