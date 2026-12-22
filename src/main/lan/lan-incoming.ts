/** What a device may send the second-screen server, and how a message from one is read (it is not trusted). */
import { LookupRefusal } from '@shared/lan-refusal'

/** What a device may send. Anything else is dropped. */
export type Incoming =
  | { t: 'pair'; code: unknown; name?: unknown; kind?: unknown }
  | { t: 'hello'; token: unknown; syncVersion?: unknown; syncSchema?: unknown }
  | { t: 'cmd'; name: unknown; args: unknown }
  | { t: 'query'; id: unknown; name: unknown; args: unknown }
  | { t: 'report'; code: unknown; detail?: unknown }
  /** A twin says its computer is going to sleep, so it will be silent until it connects again. */
  | { t: 'asleep' }

/**
 * @param name A lookup's name as a device sent it.
 * @returns A short, safe version of it for the log: a device is not trusted to write what it likes there.
 */
export function logName(name: unknown): string {
  return typeof name === 'string' ? `"${name.slice(0, 40).replace(/[^\w.:-]/g, '?')}"` : '(not a name)'
}

/**
 * @param text A message as a device sent it.
 * @returns The message when it is one of the kinds a device may send, otherwise null. Never throws.
 */
export function parseIncoming(text: string): Incoming | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (record.t === 'pair') return { t: 'pair', code: record.code, name: record.name, kind: record.kind }
  if (record.t === 'hello')
    return { t: 'hello', token: record.token, syncVersion: record.syncVersion, syncSchema: record.syncSchema }
  if (record.t === 'cmd') return { t: 'cmd', name: record.name, args: record.args }
  if (record.t === 'query') return { t: 'query', id: record.id, name: record.name, args: record.args }
  if (record.t === 'report') return { t: 'report', code: record.code, detail: record.detail }
  if (record.t === 'asleep') return { t: 'asleep' }
  return null
}

/**
 * @param message The message that was over the limit, or null when it was not one a device may send.
 * @param retryAfterMs How long the device should wait.
 * @returns What to tell it, or null: pairing and hello from a socket not yet let in have nobody to tell.
 */
export function busyReply(message: Incoming | null, retryAfterMs: number): object | null {
  if (message?.t === 'query' && typeof message.id === 'number' && Number.isSafeInteger(message.id)) {
    return { t: 'result', id: message.id, error: true, busy: true, retryAfterMs }
  }
  return message?.t === 'cmd' ? { t: 'error', message: 'busy', retryAfterMs } : null
}

/**
 * @param id The query's number.
 * @param error What the lookup threw.
 * @returns What to tell the device: a refusal gives its reason, so it does not ask again; anything else is only a failure.
 */
export function failedReply(id: number, error: unknown): object {
  return error instanceof LookupRefusal
    ? { t: 'result', id, error: true, refused: true, reason: error.reason }
    : { t: 'result', id, error: true }
}
