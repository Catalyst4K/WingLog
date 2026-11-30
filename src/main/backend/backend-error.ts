/**
 * What the backend answered when it refused a call, with the HTTP status kept as a number, so the caller decides what to do by the status and
 * not by matching the words of the message (winglog-backend's docs/plans/security-audit-v2.md, L6).
 */

/** A call the backend answered with an error status. `message` is the backend's own error text, or one that names the route and status. */
export class BackendError extends Error {
  /**
   * @param message The text to show.
   * @param status The HTTP status the backend answered with.
   * @param retryAfterSeconds How long the backend asked for the caller to wait, from its `Retry-After` header: a whole number of seconds,
   *   at most a day, or 600 when the header is there but is anything else. Undefined when the answer had no such header.
   */
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'BackendError'
  }
}

/** The longest wait taken from a `Retry-After`, seconds. */
export const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60

/** What a `Retry-After` that is not a whole number of seconds is taken to mean, seconds. */
export const DEFAULT_RETRY_AFTER_SECONDS = 600

/**
 * @param header The `Retry-After` header of an answer, or null when it has none.
 * @returns Undefined when there is no header; otherwise the whole number of seconds it says, at most a day, or 600 for anything else.
 */
export function parseRetryAfter(header: string | null): number | undefined {
  if (header === null) return undefined
  const text = header.trim()
  if (!/^[0-9]+$/.test(text)) return DEFAULT_RETRY_AFTER_SECONDS
  // A whole number too long to hold exactly is still far past a day.
  return text.length > 9 ? MAX_RETRY_AFTER_SECONDS : Math.min(Number(text), MAX_RETRY_AFTER_SECONDS)
}

/**
 * @param err Whatever a sync call threw.
 * @returns True when the backend answered 401 to a sync call: the session in use is no longer valid, whatever the words of the answer.
 */
export function isSessionRefused(err: unknown): boolean {
  return err instanceof BackendError && err.status === 401
}
