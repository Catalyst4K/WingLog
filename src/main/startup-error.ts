/**
 * What a failure to start says: the whole chain of causes for the log, and a short reason for the person. The database's migrator wraps the
 * real reason (a full disk, a locked file) in an error whose own text is the statement it was running.
 */

/** The longest reason shown in a dialog, in characters. */
export const MAX_REASON_CHARS = 300

/** An update of the database that failed, with what to tell the person; the failure itself is its cause. */
export class UpgradeFailedError extends Error {}

/**
 * @param error What was thrown.
 * @returns It and each thing it says caused it, outermost first.
 */
function chain(error: unknown): unknown[] {
  const links: unknown[] = []
  let current = error
  while (current !== undefined && current !== null && links.length < 10 && !links.includes(current)) {
    links.push(current)
    current = current instanceof Error ? current.cause : undefined
  }
  return links
}

/**
 * @param error What was thrown.
 * @returns Every link's stack or text, for the log.
 */
export function describeWithCauses(error: unknown): string {
  return chain(error)
    .map((link) => (link instanceof Error ? (link.stack ?? link.message) : String(link)))
    .join('\nCaused by: ')
}

/**
 * @param error What was thrown.
 * @returns The innermost reason's own message, cut to a length a dialog can show.
 */
export function rootReason(error: unknown): string {
  const root = chain(error).at(-1)
  const text = root instanceof Error ? root.message : String(root)
  return text.length > MAX_REASON_CHARS ? `${text.slice(0, MAX_REASON_CHARS)}…` : text
}
