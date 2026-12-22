/**
 * The twins that said their computer was going to sleep and have not connected since (winglog-backend's docs/plans/v2-polish.md, step 6),
 * so the Devices page can say a silent one is asleep rather than gone.
 */

import { logger } from '../logging/logger'
import type { Client } from './lan-client'

/** Which paired twins are asleep, as far as they have said. */
export class SleepingTwins {
  private readonly ids = new Set<number>()

  /** @returns The ids of the sleeping devices. */
  get all(): ReadonlySet<number> {
    return this.ids
  }

  /**
   * A twin says it is going to sleep. Its sockets are dropped now: the close it sends may never arrive once it sleeps, and it would
   * otherwise show as connected until a ping went unanswered. A phone has no such message, and is ignored. So is word from a socket the
   * twin has since replaced: it arrived late, and the twin is awake.
   *
   * @param client The socket that said so.
   * @param clients Every open socket; the device's own are taken out.
   */
  fellAsleep(client: Client, clients: Set<Client>): void {
    const { deviceId } = client
    if (client.kind !== 'twin' || deviceId === null) return
    // The set holds sockets in the order they connected.
    const own = [...clients].filter((other) => other.deviceId === deviceId)
    if (own.at(-1) !== client) return
    this.ids.add(deviceId)
    logger.info(`[lan] device ${deviceId} says it is going to sleep`)
    for (const open of own) {
      clients.delete(open)
      open.socket.terminate()
    }
  }

  /** @param deviceId A device that has connected again, or was removed. */
  forget(deviceId: number): void {
    this.ids.delete(deviceId)
  }

  /** Forgets them all: the server stopped, or twins were switched off. */
  clear(): void {
    this.ids.clear()
  }
}
