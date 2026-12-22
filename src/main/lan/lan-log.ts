/** Keeps what a device on the network can cause from filling the log. */

import { parseReport, parseReportDetail } from '@shared/lan-report'
import { logger } from '../logging/logger'
import type { Client } from './lan-client'

/** The most often one device's report of the same thing is written to the log, in milliseconds. */
export const REPORT_LOG_INTERVAL_MS = 60_000

/**
 * @param loggedAt When each kind of line was last written, in milliseconds; this records `now` for `key` when the line is due.
 * @param key What the line is about.
 * @param now The time, in milliseconds.
 * @param intervalMs The least time between two lines of the same kind, in milliseconds.
 * @returns True when the line should be written now: none of that kind was written within the interval.
 */
export function dueForLog(
  loggedAt: Map<string, number>,
  key: string,
  now: number,
  intervalMs: number
): boolean {
  const last = loggedAt.get(key)
  if (last !== undefined && now - last < intervalMs) return false
  loggedAt.set(key, now)
  return true
}

/**
 * @param deviceId The device, or null before it has paired.
 * @param waiting Bytes waiting to be sent to it.
 * @param limit The most that may wait.
 * @returns The line for main.log when a device that cannot take what is sent is dropped (a large flight snapshot over a slow link, or a stalled window).
 */
export function droppedForBacklog(deviceId: number | null, waiting: number, limit: number): string {
  return `[lan] device ${deviceId ?? 'not yet paired'} dropped: ${waiting} bytes waiting to be sent (limit ${limit}), so the link was closed`
}

/**
 * Writes a line to the log, unless the same thing was written for this device in the last minute, so a misbehaving page cannot fill it.
 *
 * @param client The device.
 * @param key What the line is about.
 * @param now The time, in milliseconds.
 * @param line The line.
 */
export function logOncePerMinute(client: Client, key: string, now: number, line: string): void {
  if (dueForLog(client.reportedAt, key, now, REPORT_LOG_INTERVAL_MS)) logger.warn(line)
}

/**
 * Writes what a device says to the log, so both sides of a problem are there: what it gave up on, and that it heard what the PC pushed.
 * Only a code from the fixed list is written, with a detail only where the code takes one and it is acceptable, and the same code from the
 * same device at most once a minute.
 *
 * @param client The device.
 * @param code What it sent.
 * @param detail What it sent with it.
 * @param now The time, in milliseconds.
 */
export function logDeviceReport(client: Client, code: unknown, detail: unknown, now: number): void {
  const known = parseReport(code)
  if (!known) {
    logOncePerMinute(
      client,
      'unknown',
      now,
      `[lan] device ${client.deviceId} sent a report the PC does not know`
    )
    return
  }
  const text = parseReportDetail(known, detail)
  logOncePerMinute(
    client,
    known,
    now,
    `[lan] device ${client.deviceId} reports ${known}${text ? `: ${text}` : ''}`
  )
}

/**
 * Writes how many of a device's messages were refused as busy since the last round, once a round, so a flood is one line.
 *
 * @param client The device.
 * @param periodMs How long a round is, in milliseconds.
 */
export function logBusyRefusals(client: Client, periodMs: number): void {
  if (client.busyRefusals === 0) return
  logger.warn(
    `[lan] device ${client.deviceId ?? 'not paired'}: ${client.busyRefusals} messages refused as busy in the last ${periodMs / 1000} s`
  )
  client.busyRefusals = 0
}
