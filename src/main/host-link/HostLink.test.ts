import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkSocket } from '@shared/lan-connection'
import type { HostLinkStatus } from '@shared/ipc'
import { logger } from '../logging/logger'
import { LiveHub } from '../live/LiveHub'
import { HostLink, HOST_LINK_TOPICS } from './HostLink'
import { FlightMirror, HELD_BACK, mapFlightTopic } from './flight-mirror'
import { FlightRelay } from './flight-relay'
import type { TwinSyncStatus } from './TwinSync'
import type { HostLinkStore, StoredHostLink } from './host-link-store'
import type { SocketPin } from './ws-socket'
import { SYNC_PROTOCOL_VERSION } from '../sync/sync-version'

vi.mock('../logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

/** A socket the test drives: what the client sent, and what the host "says". */
class FakeSocket implements LinkSocket {
  readyState = 1
  sent: Record<string, unknown>[] = []
  closed = false
  onopen: ((event: never) => void) | null = null
  onmessage: ((event: never) => void) | null = null
  onclose: ((event: never) => void) | null = null
  constructor(readonly url: string) {}
  send(text: string): void {
    this.sent.push(JSON.parse(text) as Record<string, unknown>)
  }
  close(): void {
    this.closed = true
  }
  open(): void {
    this.onopen?.(undefined as never)
  }
  hear(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) } as never)
  }
  drop(): void {
    this.onclose?.(undefined as never)
  }
}

function memoryStore(
  initial: StoredHostLink | null = null
): HostLinkStore & { saved: StoredHostLink[]; cleared: number } {
  const store = {
    saved: [] as StoredHostLink[],
    cleared: 0,
    load: () => Promise.resolve(initial),
    save: (link: StoredHostLink) => {
      store.saved.push(link)
      return Promise.resolve()
    },
    clear: () => {
      store.cleared += 1
    }
  }
  return store
}

const IDLE = { state: 'idle', lastSyncedAt: null, problem: null } as const

/** The pin of the sim PC's certificate in these tests. */
const PIN = 'p'.repeat(43)

/** The refusal's English wording when there is no sim PC to reach: pair this computer with one. */
const NOT_PAIRED = "This computer isn't paired with a sim PC. Pair it in Settings → Devices."

/** The refusal's English wording when the sim PC's connection was refused (its certificate changed, or it is not secure). */
const REFUSED = "This computer refused the sim PC's connection. See Settings → Devices."

/** The refusal's English wording when the link is down or reconnecting: try again. */
const NOT_CONNECTED =
  "The sim PC isn't connected right now (the link may be reconnecting). Try again in a moment."

describe('HostLink', () => {
  let hub: LiveHub
  let sockets: FakeSocket[]
  /** What each socket was given to check the certificate against, in the order they were opened. */
  let pins: SocketPin[]
  let tokensGiven: (string | null)[]
  let statuses: HostLinkStatus[]

  beforeEach(() => {
    hub = new LiveHub()
    sockets = []
    pins = []
    tokensGiven = []
    statuses = []
  })

  afterEach(() => vi.useRealTimers())

  /** Drops the link and lets it open again, on a new socket as a real one does: what was held stays until the host says otherwise. */
  function dropAndReconnect(): FakeSocket | undefined {
    vi.useFakeTimers()
    sockets[0]?.drop()
    vi.advanceTimersByTime(1000)
    vi.useRealTimers()
    sockets[1]?.open()
    return sockets[1]
  }

  function make(store: HostLinkStore): HostLink {
    return new HostLink({
      hub,
      store,
      createSocket: (url, pin, token) => {
        const socket = new FakeSocket(url)
        sockets.push(socket)
        pins.push(pin)
        tokensGiven.push(token)
        return socket
      },
      deviceName: 'WingLog on MAC',
      onStatus: (status) => statuses.push(status)
    })
  }

  const SNAPSHOT = {
    t: 'snapshot',
    topics: {
      beyondAtcState: { facility: null },
      storageStatus: { freeBytes: 1 },
      simConnectionStatus: { state: 'connected', simConnectVersion: '0.4' }
    },
    flight: null
  }

  it('starts unpaired with nothing stored, and connects to nothing', async () => {
    const link = make(memoryStore())
    await link.start()
    expect(link.getStatus()).toEqual({
      state: 'unpaired',
      address: null,
      paired: false,
      hostSim: null,
      sync: IDLE
    })
    expect(sockets).toHaveLength(0)
  })

  it('does not connect to a stored address outside the home network, such as one edited by hand (review of L8)', async () => {
    for (const address of ['8.8.8.8:5051', 'example.com:5051', 'not an address']) {
      const link = make(memoryStore({ address, token: 'tok', pin: PIN }))
      await link.start()
      expect(link.getStatus().state, address).toBe('unpaired')
    }
    expect(sockets).toHaveLength(0)
  })

  it('reads a pairing stored by name, from before pairing by name was dropped, as not paired, and can pair again', async () => {
    const link = make(memoryStore({ address: 'simpc.local:5051', token: 'tok', pin: PIN }))
    await link.start()
    expect(link.getStatus()).toEqual({
      state: 'unpaired',
      address: null,
      paired: false,
      hostSim: null,
      sync: IDLE
    })
    expect(sockets).toHaveLength(0)
    link.pair('192.168.1.20:5051', '123456')
    expect(link.getStatus().address).toBe('192.168.1.20:5051')
    // The address alone is not a pairing: no token is held until the sim PC gives one.
    expect(link.getStatus().paired).toBe(false)
    expect(sockets).toHaveLength(1)
  })

  it('pairs with the code, keeps the token it is given and follows the host topics into the hub', () => {
    const store = memoryStore()
    const link = make(store)
    link.pair('http://192.168.1.20:5051/', '123456')
    expect(sockets[0]?.url).toBe('wss://192.168.1.20:5051/live')
    sockets[0]?.open()
    expect(sockets[0]?.sent[0]).toEqual({ t: 'pair', code: '123456', name: 'WingLog on MAC', kind: 'twin' })
    // A typed pairing takes the certificate the sim PC shows on this connection.
    expect(pins[0]?.expected).toBeNull()
    pins[0]?.onCertificate(PIN)
    sockets[0]?.hear({ t: 'paired', token: 'tok-1' })
    sockets[0]?.hear(SNAPSHOT)
    expect(store.saved).toEqual([{ address: '192.168.1.20:5051', token: 'tok-1', pin: PIN }])
    expect(link.getStatus()).toEqual({
      state: 'connected',
      address: '192.168.1.20:5051',
      paired: true,
      hostSim: 'connected',
      sync: IDLE
    })
    expect(hub.snapshot().beyondAtcState).toEqual({ facility: null })
    expect(hub.snapshot().simConnectionStatus).toEqual({ state: 'connected', simConnectVersion: '0.4' })
    // This computer's own disk warning is not replaced by the host's.
    expect(hub.snapshot().storageStatus).toBeUndefined()
    expect(statuses.at(-1)?.state).toBe('connected')
  })

  it('follows each later topic the host publishes', () => {
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    sockets[0]?.hear({ t: 'topic', name: 'gsxRemoteStatus', payload: { state: 'connected' } })
    sockets[0]?.hear({ t: 'topic', name: 'storageStatus', payload: { freeBytes: 2 } })
    expect(hub.snapshot().gsxRemoteStatus).toEqual({ state: 'connected' })
    expect(hub.snapshot().storageStatus).toBeUndefined()
    expect(HOST_LINK_TOPICS).not.toContain('storageStatus')
    expect(HOST_LINK_TOPICS).toContain('beyondAtcTranscript')
  })

  it('follows a topic the host clears to null, not only the values it sets: the finished GSX routine is gone from the twin too (flight 436)', () => {
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    const stopped = { routineId: 'r', routineName: '777 Departure', state: 'stopped' }
    sockets[0]?.hear({ t: 'topic', name: 'gsxRoutine', payload: stopped })
    expect(hub.snapshot().gsxRoutine).toEqual(stopped)
    // The host's driver publishes null two minutes after a routine ends.
    sockets[0]?.hear({ t: 'topic', name: 'gsxRoutine', payload: null })
    expect(hub.snapshot().gsxRoutine).toBeNull()
  })

  it('takes a null from the host in its snapshot after a reconnect, replacing the value held from before the link dropped', () => {
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    sockets[0]?.hear({ t: 'topic', name: 'taxiRoute', payload: { points: [] } })
    sockets[0]?.hear({ t: 'topic', name: 'gsxRemotePrompt', payload: { title: 'x' } })
    const next = dropAndReconnect()
    // While it was down the host cleared both.
    next?.hear({ t: 'snapshot', topics: { taxiRoute: null, gsxRemotePrompt: null }, flight: null })
    expect(hub.snapshot().taxiRoute).toBeNull()
    expect(hub.snapshot().gsxRemotePrompt).toBeNull()
  })

  it('reconnects with the stored token at start, checking the stored pin', async () => {
    const link = make(memoryStore({ address: '10.0.0.7:49321', token: 'saved-token', pin: PIN }))
    await link.start()
    expect(sockets[0]?.url).toBe('wss://10.0.0.7:49321/live')
    expect(pins[0]?.expected).toBe(PIN)
    sockets[0]?.open()
    // The hello says this computer's sync version (so the sim PC can show which computer to update), and the token also goes in the upgrade request.
    expect(sockets[0]?.sent[0]).toEqual({
      t: 'hello',
      token: 'saved-token',
      syncVersion: SYNC_PROTOCOL_VERSION
    })
    expect(tokensGiven[0]).toBe('saved-token')
    expect(link.getStatus().state).toBe('connecting')
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    expect(link.getStatus().state).toBe('connected')
  })

  it('says so when the code is wrong', () => {
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '000000')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'denied' })
    expect(link.getStatus().state).toBe('wrong-code')
    expect(link.getStatus().paired).toBe(false)
  })

  it('refuses an address that is not on the home network, and opens nothing', () => {
    const link = make(memoryStore())
    expect(() => link.pair('example.com:5051', '123456')).toThrow('address')
    expect(() => link.pair('8.8.8.8:5051', '123456')).toThrow('address')
    expect(() => link.pair('simpc.local:5051', '123456')).toThrow('address')
    expect(sockets).toHaveLength(0)
    expect(link.getStatus().state).toBe('unpaired')
  })

  it('sends the host a command once connected, and refuses before', async () => {
    const link = make(memoryStore())
    expect(() => link.command('atc.setAction', ['Request Taxi'])).toThrow(NOT_PAIRED)
    await expect(link.query('stands', 'EGLL')).rejects.toThrow(NOT_PAIRED)
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    link.command('atc.setAction', ['Request Taxi'])
    expect(sockets[0]?.sent.at(-1)).toEqual({ t: 'cmd', name: 'atc.setAction', args: ['Request Taxi'] })
  })

  it('says the link may be reconnecting for a paired link that is down, for a command, a command after a sync and a lookup, and for Finish and Stop', async () => {
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    sockets[0]?.drop()
    expect(link.getStatus().state).toBe('offline')
    expect(() => link.command('atc.setAction', ['Request Taxi'])).toThrow(NOT_CONNECTED)
    await expect(link.commandAfterSync('gsx.startRoutine', ['r'])).rejects.toThrow(NOT_CONNECTED)
    await expect(link.query('stands', 'EGLL')).rejects.toThrow(NOT_CONNECTED)
    const relay = new FlightRelay(null as never)
    relay.bind(
      { run: () => Promise.resolve(false), connected: () => false, refusal: () => link.refusalText() },
      (name, ...args) => link.query(name, ...args)
    )
    await expect(relay.finish()).rejects.toThrow(NOT_CONNECTED)
    await expect(relay.stop()).rejects.toThrow(NOT_CONNECTED)
  })

  /** A link that is up with the sim PC's answer to one lookup kept, then dropped. */
  function pairedAndUp(): HostLink {
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    return link
  }

  it('opens the pairing connection with no token and the pin to be learnt, and the reconnect after paired with the token and the pin it saw (audit S1)', () => {
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    expect(tokensGiven[0]).toBeNull()
    expect(pins[0]?.expected).toBeNull()
    pins[0]?.onCertificate('seen-pin')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 'the-token' })
    // The sim PC closes the pairing socket; the link opens again at once.
    sockets[0]?.drop()
    expect(sockets).toHaveLength(2)
    expect(tokensGiven[1]).toBe('the-token')
    expect(pins[1]?.expected).toBe('seen-pin')
    expect(link.getStatus().state).toBe('connecting')
  })

  it('shows Not paired, not a changed certificate, when the token is refused on the reconnect straight after pairing (audit S6)', () => {
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    pins[0]?.onCertificate('seen-pin')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 'the-token' })
    sockets[0]?.drop()
    sockets[1]?.hear({ t: 'denied' })
    sockets[1]?.drop()
    expect(sockets).toHaveLength(2)
    expect(link.getStatus().state).toBe('unpaired')
  })

  it('still answers a lookup it kept while the link is down, as the procedure picker and the taxi chart need', async () => {
    const link = pairedAndUp()
    const asked = link.query('navdata.listSids', 'ZUCK', '03L')
    sockets[0]?.hear({ t: 'result', id: 1, data: [{ identifier: 'VILU1Z' }] })
    await asked
    sockets[0]?.drop()
    expect(link.getStatus().state).toBe('offline')
    await expect(link.query('navdata.listSids', 'ZUCK', '03L')).resolves.toEqual([{ identifier: 'VILU1Z' }])
    // A lookup it did not keep is refused, in the pilot's language.
    await expect(link.query('stands', 'EGLL')).rejects.toThrow(NOT_CONNECTED)
  })

  it('gives a lookup that was waiting when the link dropped, and is given up on, the translated text', async () => {
    vi.useFakeTimers()
    try {
      // Started from the stored pairing, as the app does: the connection's heartbeat is what gives up on a lookup.
      const link = make(memoryStore({ address: '192.168.1.20:5051', token: 't', pin: PIN }))
      await link.start()
      sockets[0]?.open()
      sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
      const failure = expect(link.query('stands', 'EGLL')).rejects.toThrow(NOT_CONNECTED)
      sockets[0]?.drop()
      vi.advanceTimersByTime(60_000)
      await failure
    } finally {
      vi.useRealTimers()
    }
  })

  describe('a lookup the sim PC itself fails, in the pilot’s language (ideas.md, loose end from twin-cancel-and-clearance-log)', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      // No jitter: the retries wait 1, 2 and 4 seconds.
      vi.spyOn(Math, 'random').mockReturnValue(1)
    })
    afterEach(() => void vi.restoreAllMocks())

    /** Moves time on in steps with the sim PC's heartbeat arriving, so a long wait is not taken for a dead link. */
    function waitWithHeartbeat(ms: number): void {
      for (let left = ms; left > 0; left -= 5000) {
        vi.advanceTimersByTime(Math.min(5000, left))
        sockets[0]?.hear({ t: 'hb' })
      }
    }

    it('says the sim PC could not answer when it fails on every try (an error with no refusal): a failure is asked again, three times, and then reported as one', async () => {
      const link = pairedAndUp()
      const outcome = link.query('stands', 'EGLL').then(
        () => 'answered',
        (error: Error) => error.message
      )
      for (const [id, waitMs] of [
        [1, 1000],
        [2, 2000],
        [3, 4000]
      ] as const) {
        sockets[0]?.hear({ t: 'result', id, error: true })
        vi.advanceTimersByTime(waitMs)
      }
      sockets[0]?.hear({ t: 'result', id: 4, error: true })
      expect(await outcome).toBe("The sim PC couldn't answer. Try again in a moment.")
    })

    it.each([
      ['no-flight', 'The sim PC does not have that flight yet. Try again in a moment.'],
      ['not-planned', 'That flight has already started, or was cancelled, on the sim PC.'],
      ['other-flight-tracking', 'The sim PC is already tracking another flight.'],
      ['not-tracked', 'That is not the flight the sim PC is tracking now.'],
      ['invalid', "The sim PC didn't accept that request. Look at WingLog on the sim PC."]
    ])(
      'gives up at once on a refusal (%s), asks the sim PC once, and says why in the pilot’s language',
      async (reason, words) => {
        const link = pairedAndUp()
        const outcome = link.query('flight.cancel', 'uuid-1').then(
          () => 'answered',
          (error: Error) => error.message
        )
        sockets[0]?.hear({ t: 'result', id: 1, error: true, refused: true, reason })
        expect(await outcome).toBe(words)
        // No retry after 1, 2 or 4 seconds.
        vi.advanceTimersByTime(10_000)
        expect(sockets[0]?.sent.filter((m) => (m as { t?: string }).t === 'query')).toHaveLength(1)
      }
    )

    it('shows the generic refusal text for a reason this build does not know, and never the sim PC’s own words', async () => {
      const link = pairedAndUp()
      const outcome = link.query('flight.cancel', 'uuid-1').then(
        () => 'answered',
        (error: Error) => error.message
      )
      sockets[0]?.hear({ t: 'result', id: 1, error: true, refused: true, reason: '<b>newer-reason</b>' })
      expect(await outcome).toBe(
        'The sim PC turned that down. The flight may have changed there: look at WingLog on the sim PC.'
      )
    })

    it('says the sim PC did not answer in time when it never answers', async () => {
      const link = pairedAndUp()
      const outcome = link.query('airfields').then(
        () => 'answered',
        (error: Error) => error.message
      )
      // Four tries of ten seconds each, with waits of 1, 2 and 4 seconds between them.
      waitWithHeartbeat(4 * 10_000 + 1000 + 2000 + 4000)
      expect(await outcome).toBe("The sim PC didn't answer in time. Try again in a moment.")
      expect(link.getStatus().state).toBe('connected')
    })
  })

  it('says to pair when the sim PC no longer knows this computer or the code was wrong, and that the connection was refused when its certificate changed or it is not secure', async () => {
    const denied = pairedAndUp()
    sockets[0]?.hear({ t: 'denied' })
    sockets[0]?.drop()
    expect(denied.getStatus().state).toBe('unpaired')
    expect(() => denied.command('atc.setAction', ['x'])).toThrow(NOT_PAIRED)
    await expect(denied.query('stands', 'EGLL')).rejects.toThrow(NOT_PAIRED)

    const wrong = make(memoryStore())
    wrong.pair('192.168.1.20:5051', '000000')
    sockets.at(-1)?.open()
    sockets.at(-1)?.hear({ t: 'denied' })
    expect(wrong.getStatus().state).toBe('wrong-code')
    expect(() => wrong.command('atc.setAction', ['x'])).toThrow(NOT_PAIRED)

    const changed = make(memoryStore())
    changed.pair('192.168.1.20:5051', '123456')
    pins.at(-1)?.onRefused?.('certificate-changed')
    expect(changed.getStatus().state).toBe('certificate-changed')
    expect(() => changed.command('atc.setAction', ['x'])).toThrow(REFUSED)
    await expect(changed.commandAfterSync('gsx.startRoutine', ['r'])).rejects.toThrow(REFUSED)
  })

  it('says to pair after Forget, from the same text the relay uses', async () => {
    const link = pairedAndUp()
    link.forget()
    expect(link.refusalText()).toBe(NOT_PAIRED)
    expect(() => link.command('atc.setAction', ['x'])).toThrow(NOT_PAIRED)
  })

  it('treats a link stored before encryption (no pin) as not paired: it says to pair, not to wait', async () => {
    const link = make(memoryStore({ address: '192.168.1.20:5051', token: 't', pin: null }))
    await link.start()
    expect(link.getStatus().state).toBe('unpaired')
    expect(() => link.command('atc.setAction', ['Request Taxi'])).toThrow(NOT_PAIRED)
  })

  it('writes one main.log line for each change of the link state, including connecting again after a drop', () => {
    vi.mocked(logger.info).mockClear()
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    sockets[0]?.drop()
    link.pair('192.168.1.20:5051', '123456')
    const lines = vi
      .mocked(logger.info)
      .mock.calls.map((call) => String(call[0]))
      .filter((line) => line.startsWith('[host-link] link'))
    expect(lines).toEqual([
      '[host-link] link to the sim PC: connecting',
      '[host-link] link to the sim PC: connected',
      '[host-link] link to the sim PC: offline',
      '[host-link] link to the sim PC: connecting'
    ])
  })

  it('sends a command after the two databases are level, so what was just made here is on the host first', async () => {
    const order: string[] = []
    let release: () => void = () => {}
    const link = new HostLink({
      hub,
      store: memoryStore(),
      createSocket: (url) => {
        const socket = new FakeSocket(url)
        sockets.push(socket)
        return socket
      },
      deviceName: 'WingLog on MAC',
      onStatus: () => {},
      sync: {
        run: () => {
          order.push('sync started')
          return new Promise<boolean>((resolve) => {
            release = () => {
              order.push('sync ended')
              resolve(true)
            }
          })
        },
        syncSoon: () => undefined,
        status: () => IDLE,
        forgetCursors: () => undefined,
        onChange: () => undefined
      }
    })
    await expect(link.commandAfterSync('gsx.startRoutine', ['my-routine'])).rejects.toThrow(NOT_PAIRED)
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    const sentBefore = sockets[0]?.sent.length ?? 0
    const sending = link.commandAfterSync('gsx.startRoutine', ['my-routine'])
    // Nothing is sent while the sync is running.
    await Promise.resolve()
    expect(sockets[0]?.sent.length).toBe(sentBefore)
    release()
    await sending
    expect(order).toEqual(['sync started', 'sync ended'])
    expect(sockets[0]?.sent.at(-1)).toEqual({ t: 'cmd', name: 'gsx.startRoutine', args: ['my-routine'] })
  })

  it('can be stopped twice, while connected (a cancelled quit fires before-quit again)', () => {
    vi.useFakeTimers()
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear(SNAPSHOT)
    link.stop()
    expect(() => link.stop()).not.toThrow()
    vi.advanceTimersByTime(60_000)
    expect(sockets).toHaveLength(1)
  })

  it('takes GSX’s question off this computer when the link drops, and shows it again if the host still has it', () => {
    vi.useFakeTimers()
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    pins[0]?.onCertificate(PIN)
    sockets[0]?.hear({ t: 'paired', token: 't' })
    const asking = {
      ...SNAPSHOT,
      topics: {
        gsxRemoteMenu: { menuShown: true, title: 'Select pushback direction', entries: ['Left', 'Right'] },
        gsxRemotePrompt: { kind: 'text', gen: 1 }
      }
    }
    sockets[0]?.hear(asking)
    expect(hub.snapshot().gsxRemoteMenu).toMatchObject({ menuShown: true })
    sockets[0]?.drop()
    expect(hub.snapshot().gsxRemoteMenu).toMatchObject({ menuShown: false, entries: [] })
    expect(hub.snapshot().gsxRemotePrompt).toBeNull()

    vi.advanceTimersByTime(60_000)
    sockets.at(-1)?.open()
    sockets.at(-1)?.hear(asking)
    expect(hub.snapshot().gsxRemoteMenu).toMatchObject({ menuShown: true })
    link.stop()
  })

  it('marks the host sim disconnected when the link drops, so stale telemetry is not shown as live', () => {
    vi.useFakeTimers()
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    pins[0]?.onCertificate(PIN)
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear(SNAPSHOT)
    expect(hub.snapshot().simConnectionStatus).toMatchObject({ state: 'connected' })
    sockets[0]?.drop()
    expect(link.getStatus()).toEqual({
      state: 'offline',
      address: '192.168.1.20:5051',
      paired: true,
      hostSim: 'disconnected',
      sync: IDLE
    })
    expect(hub.snapshot().simConnectionStatus).toEqual({ state: 'disconnected' })
    link.stop()
  })

  it('drops the cursors kept for the old sim PC whenever it pairs and when it forgets, before anything new is synced (audit M8)', () => {
    const events: string[] = []
    const link = new HostLink({
      hub,
      store: memoryStore(),
      createSocket: (url) => {
        const socket = new FakeSocket(url)
        sockets.push(socket)
        events.push('socket')
        return socket
      },
      deviceName: 'WingLog on MAC',
      onStatus: () => {},
      sync: {
        run: () => Promise.resolve(true),
        syncSoon: () => undefined,
        status: () => IDLE,
        forgetCursors: () => void events.push('forget cursors'),
        onChange: () => undefined
      }
    })
    link.pair('192.168.1.20:5051', '123456')
    expect(events).toEqual(['forget cursors', 'socket'])
    link.forget()
    expect(events).toEqual(['forget cursors', 'socket', 'forget cursors'])
  })

  it('forgets the sim PC: closes the link, deletes the stored token and goes back to unpaired', () => {
    const store = memoryStore()
    const link = make(store)
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    link.forget()
    expect(sockets[0]?.closed).toBe(true)
    expect(store.cleared).toBe(1)
    expect(link.getStatus()).toEqual({
      state: 'unpaired',
      address: null,
      paired: false,
      hostSim: null,
      sync: IDLE
    })
  })

  it('asks for a sync when the link comes up and when the host says its data changed, and shows the sync in its status', () => {
    const asked: number[] = []
    let current: TwinSyncStatus = IDLE
    let changed: () => void = () => {}
    const link = new HostLink({
      hub,
      store: memoryStore(),
      createSocket: (url) => {
        const socket = new FakeSocket(url)
        sockets.push(socket)
        return socket
      },
      deviceName: 'WingLog on MAC',
      onStatus: (status) => statuses.push(status),
      sync: {
        run: () => Promise.resolve(true),
        syncSoon: (delayMs) => void asked.push(delayMs),
        status: () => current,
        forgetCursors: () => undefined,
        onChange: (listener) => (changed = listener)
      }
    })
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    expect(asked).toEqual([])
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    expect(asked).toEqual([0])
    sockets[0]?.hear({ t: 'sync' })
    expect(asked).toEqual([0, 500])
    current = { state: 'syncing', lastSyncedAt: '2026-11-08T12:00:00.000Z', problem: null }
    const before = statuses.length
    changed()
    expect(statuses.length).toBe(before + 1)
    expect(link.getStatus().sync).toEqual(current)
  })

  it('re-labels a topic on its way in, and holds back one that cannot be re-labelled yet', () => {
    const link = new HostLink({
      hub,
      store: memoryStore(),
      createSocket: (url) => {
        const socket = new FakeSocket(url)
        sockets.push(socket)
        return socket
      },
      deviceName: 'WingLog on MAC',
      onStatus: () => {},
      mapTopic: (topic, payload) =>
        topic === 'trackingPoint'
          ? (payload as { flightId: number }).flightId === 7
            ? { flightId: 3 }
            : HELD_BACK
          : payload
    })
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    sockets[0]?.hear({ t: 'topic', name: 'trackingPoint', payload: { flightId: 7 } })
    expect(hub.snapshot().trackingPoint).toEqual({ flightId: 3 })
    sockets[0]?.hear({ t: 'topic', name: 'trackingPoint', payload: { flightId: 99 } })
    expect(hub.snapshot().trackingPoint).toEqual({ flightId: 3 })
    sockets[0]?.hear({ t: 'topic', name: 'gsxRemoteStatus', payload: { state: 'connected' } })
    expect(hub.snapshot().gsxRemoteStatus).toEqual({ state: 'connected' })
  })

  it('takes a null only for a topic that can be cleared: a null for the live telemetry or a transcript from a host on another version changes nothing', () => {
    const link = make(memoryStore())
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
    sockets[0]?.hear({
      t: 'topic',
      name: 'beyondAtcTranscript',
      payload: [{ speaker: 'atc', text: 'x', ts: 1 }]
    })
    sockets[0]?.hear({ t: 'topic', name: 'gsxRoutine', payload: { state: 'running' } })
    sockets[0]?.hear({ t: 'topic', name: 'beyondAtcTranscript', payload: null })
    sockets[0]?.hear({ t: 'topic', name: 'simTelemetry', payload: null })
    sockets[0]?.hear({ t: 'topic', name: 'simConnectionStatus', payload: null })
    sockets[0]?.hear({ t: 'topic', name: 'gsxRoutine', payload: null })
    const held = hub.snapshot()
    expect(held.beyondAtcTranscript).toEqual([{ speaker: 'atc', text: 'x', ts: 1 }])
    expect(held).not.toHaveProperty('simTelemetry')
    expect(held.gsxRoutine).toBeNull()
  })

  it('a null in a reconnect snapshot clears each clearable topic, and the real mapper lets it through (the sim PC restarted before it cleared them)', () => {
    const link = new HostLink({
      hub,
      store: memoryStore(),
      createSocket: (url) => {
        const socket = new FakeSocket(url)
        sockets.push(socket)
        return socket
      },
      deviceName: 'WingLog on MAC',
      onStatus: () => {},
      mapTopic: (topic, payload) => mapFlightTopic(new FlightMirror(() => 3), topic, payload)
    })
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({
      t: 'snapshot',
      topics: { gsxRoutine: { state: 'stopped' }, taxiRoute: { kind: 'exact' } },
      flight: null
    })
    const next = dropAndReconnect()
    // The PC restarted: it sends the clearable topics it has not published as null.
    next?.hear({
      t: 'snapshot',
      topics: { gsxRoutine: null, taxiRoute: null, plannedRoute: null },
      flight: null
    })
    const held = hub.snapshot()
    expect(held.gsxRoutine).toBeNull()
    expect(held.taxiRoute).toBeNull()
    expect(held.plannedRoute).toBeNull()
  })

  describe('the sim PC’s procedure choice is shown only while it flies a flight (flight-test-findings step 9, option 1)', () => {
    const OLD = { sidIdent: 'OLD1A' }
    const FLYING = { flight: { flightId: 7, uuid: 'u', tracking: true }, trackPoints: [] }

    /** A link to a sim PC with the real mapper and a mirror that follows its flight. */
    function followingLink(): void {
      const mirror = new FlightMirror(() => 3)
      const link = new HostLink({
        hub,
        store: memoryStore(),
        createSocket: (url) => {
          const socket = new FakeSocket(url)
          sockets.push(socket)
          return socket
        },
        deviceName: 'WingLog on MAC',
        onStatus: () => {},
        mapTopic: (topic, payload) => mapFlightTopic(mirror, topic, payload),
        onFlight: (flight, track) => (flight ? mirror.setFlight(flight as never, track) : mirror.clear())
      })
      link.pair('192.168.1.20:5051', '123456')
      sockets[0]?.open()
      sockets[0]?.hear({ t: 'paired', token: 't' })
    }

    it('leaves it out while the sim PC flies nothing: this computer’s own store is the one writer', () => {
      followingLink()
      hub.publish('procedureSelection', { sidIdent: 'OWN1A' } as never)
      sockets[0]?.hear({ t: 'snapshot', topics: { procedureSelection: OLD }, flight: null })
      sockets[0]?.hear({ t: 'topic', name: 'procedureSelection', payload: OLD })
      expect(hub.snapshot().procedureSelection).toEqual({ sidIdent: 'OWN1A' })
    })

    it('shows it while the sim PC flies, and when the flight message comes after the choice (the sim PC publishes it as tracking starts)', () => {
      followingLink()
      sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
      sockets[0]?.hear({ t: 'topic', name: 'procedureSelection', payload: OLD })
      expect(hub.snapshot().procedureSelection).toBeUndefined()
      sockets[0]?.hear({ t: 'flight', flight: FLYING })
      expect(hub.snapshot().procedureSelection).toEqual(OLD)
      // And a change while it flies is shown at once.
      sockets[0]?.hear({ t: 'topic', name: 'procedureSelection', payload: { sidIdent: 'NEW2B' } })
      expect(hub.snapshot().procedureSelection).toEqual({ sidIdent: 'NEW2B' })
    })

    it('shows the sim PC’s last choice when it starts flying a flight whose choice it has not changed since (no new topic comes)', () => {
      followingLink()
      sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: FLYING })
      sockets[0]?.hear({ t: 'topic', name: 'procedureSelection', payload: OLD })
      expect(hub.snapshot().procedureSelection).toEqual(OLD)
      // The flight ends; the box goes back to this computer's own store (nothing here), and the sim PC's next planned flight has the same choice.
      sockets[0]?.hear({ t: 'flight', flight: null })
      hub.publish('procedureSelection', { sidIdent: 'OWN1A' } as never)
      sockets[0]?.hear({ t: 'flight', flight: FLYING })
      expect(hub.snapshot().procedureSelection).toEqual(OLD)
    })

    it('shows the choice of a flight already flying when the link comes up', () => {
      followingLink()
      sockets[0]?.hear({ t: 'snapshot', topics: { procedureSelection: OLD }, flight: FLYING })
      expect(hub.snapshot().procedureSelection).toEqual(OLD)
    })

    it('a reconnect snapshot replaces what was held back, so a flight that starts later does not show a stale choice', () => {
      followingLink()
      sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: null })
      sockets[0]?.hear({ t: 'topic', name: 'procedureSelection', payload: OLD })
      const next = dropAndReconnect()
      // The sim PC cleared its choice while the link was down: the snapshot says so explicitly.
      next?.hear({ t: 'snapshot', topics: { procedureSelection: null }, flight: null })
      next?.hear({ t: 'flight', flight: FLYING })
      expect(hub.snapshot().procedureSelection).toBeNull()
    })
  })

  it('tells who follows the flight when the host shows one, and when the link is closed', () => {
    const seen: (string | null)[] = []
    const link = new HostLink({
      hub,
      store: memoryStore(),
      createSocket: (url) => {
        const socket = new FakeSocket(url)
        sockets.push(socket)
        return socket
      },
      deviceName: 'WingLog on MAC',
      onStatus: () => {},
      onFlight: (flight, points) => {
        seen.push(flight ? 'flight' : null)
        // The points are read when asked for: none yet from a flight just shown, and none once the link is closed.
        expect(points()).toEqual([])
      }
    })
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear({ t: 'snapshot', topics: {}, flight: { flight: { flightId: 7 }, trackPoints: [] } })
    expect(seen.at(-1)).toBe('flight')
    link.forget()
    expect(seen.at(-1)).toBeNull()
  })

  it('stays paired when the token could not be stored, and says so in the log', async () => {
    const store = { ...memoryStore(), save: () => Promise.reject(new Error('keychain locked')) }
    const link = make(store)
    link.pair('192.168.1.20:5051', '123456')
    sockets[0]?.open()
    pins[0]?.onCertificate(PIN)
    sockets[0]?.hear({ t: 'paired', token: 't' })
    sockets[0]?.hear(SNAPSHOT)
    await vi.waitFor(() =>
      expect(logger.warn).toHaveBeenCalledWith('[host-link] could not store the token:', expect.any(Error))
    )
    expect(link.getStatus().state).toBe('connected')
  })

  describe('a pairing that gets no answer, and a pairing that ends', () => {
    it('says the sim PC could not be reached when the socket closes before the code is answered, not "Not paired"', () => {
      const link = make(memoryStore())
      link.pair('192.168.1.20:5051', '123456')
      sockets[0]?.drop()
      expect(link.getStatus()).toMatchObject({ state: 'unreachable', paired: false })
      // The next try starts clean.
      link.pair('192.168.1.21:5051', '123456')
      expect(link.getStatus().state).toBe('connecting')
    })

    it('takes the sim PC’s live sim state and flight off this computer when it is removed there', () => {
      const flights: unknown[] = []
      const link = new HostLink({
        hub,
        store: memoryStore(),
        createSocket: (url, pin) => {
          const socket = new FakeSocket(url)
          sockets.push(socket)
          pins.push(pin)
          return socket
        },
        deviceName: 'WingLog on MAC',
        onStatus: () => undefined,
        onFlight: (flight) => flights.push(flight)
      })
      pairThroughSnapshot(link)
      flights.length = 0
      sockets.at(-1)?.hear({ t: 'denied' })
      expect(link.getStatus()).toMatchObject({ state: 'unpaired', hostSim: 'disconnected' })
      expect(hub.snapshot().simConnectionStatus).toEqual({ state: 'disconnected' })
      expect(flights).toEqual([null])
    })

    it('takes the sim state off this computer on Forget too', () => {
      const link = make(memoryStore())
      pairThroughSnapshot(link)
      link.forget()
      expect(hub.snapshot().simConnectionStatus).toEqual({ state: 'disconnected' })
      expect(link.getStatus().hostSim).toBeNull()
    })

    it('says when the pairing could not be written to disk', async () => {
      const store = memoryStore()
      store.save = () => Promise.reject(new Error('keychain refused'))
      const link = make(store)
      pairThroughSnapshot(link)
      await vi.waitFor(() => expect(link.getStatus().notSaved).toBe(true))
      link.forget()
      expect(link.getStatus().notSaved).toBeFalsy()
    })

    /** Pairs through the newest socket, up to the snapshot: the reconnect after `paired` is the sim PC's own close. */
    function pairThroughSnapshot(link: HostLink): void {
      link.pair('192.168.1.20:5051', '123456')
      sockets.at(-1)?.open()
      pins.at(-1)?.onCertificate(PIN)
      for (const listener of [{ t: 'paired', token: 'tok-1' }, SNAPSHOT]) sockets.at(-1)?.hear(listener)
    }
  })

  describe('Change address (v2-merge.md, R1)', () => {
    async function paired(store = memoryStore({ address: '192.168.1.20:5051', token: 'saved', pin: PIN })) {
      const link = make(store)
      await link.start()
      sockets[0]?.open()
      return { link, store }
    }

    it('connects to the new address with the same token, checking the same pin, and stores it', async () => {
      const { link, store } = await paired()
      link.changeAddress('192.168.1.44:5051')
      expect(sockets).toHaveLength(2)
      expect(sockets[1]?.url).toBe('wss://192.168.1.44:5051/live')
      expect(tokensGiven[1]).toBe('saved')
      expect(pins[1]?.expected).toBe(PIN)
      expect(store.saved).toEqual([{ address: '192.168.1.44:5051', token: 'saved', pin: PIN }])
      expect(link.getStatus()).toMatchObject({ address: '192.168.1.44:5051', paired: true })
      link.stop()
    })

    it('clears a changed-certificate refusal when the address is put right', async () => {
      const { link } = await paired()
      pins[0]?.onRefused('certificate-changed')
      expect(link.getStatus().state).toBe('certificate-changed')
      link.changeAddress('192.168.1.44:5051')
      expect(link.getStatus().state).toBe('connecting')
      link.stop()
    })

    it('says the new address could not be saved, not that the pairing was lost', async () => {
      const store = memoryStore({ address: '192.168.1.20:5051', token: 'saved', pin: PIN })
      store.save = () => Promise.reject(new Error('no keychain'))
      const { link } = await paired(store)
      link.changeAddress('192.168.1.44:5051')
      await vi.waitFor(() => expect(link.getStatus().addressNotSaved).toBe(true))
      expect(link.getStatus().notSaved).toBeUndefined()
      link.forget()
      expect(link.getStatus().addressNotSaved).toBeUndefined()
    })

    it('refuses an address off the home network, and keeps the link it has', async () => {
      const { link, store } = await paired()
      expect(() => link.changeAddress('example.com:5051')).toThrow('with its port')
      expect(() => link.changeAddress('8.8.8.8:5051')).toThrow('with its port')
      expect(sockets).toHaveLength(1)
      expect(store.saved).toEqual([])
      expect(link.getStatus().address).toBe('192.168.1.20:5051')
      link.stop()
    })

    it('does nothing with no sim PC paired, and nothing while a pairing is still waiting for its answer', () => {
      const link = make(memoryStore())
      expect(() => link.changeAddress('192.168.1.44:5051')).toThrow()
      link.pair('192.168.1.20:5051', '123456')
      expect(() => link.changeAddress('192.168.1.44:5051')).toThrow()
      expect(sockets).toHaveLength(1)
      link.stop()
    })
  })

  describe('the pinned certificate (security audit M4)', () => {
    /** A link with a pin stored, started, whose first socket is open. */
    async function stored(store = memoryStore({ address: '192.168.1.20:5051', token: 'saved', pin: PIN })) {
      const link = make(store)
      await link.start()
      return { link, store }
    }

    it('takes the certificate the sim PC shows on a pairing by address and code, and stores its pin with the token', () => {
      const store = memoryStore()
      const link = make(store)
      link.pair('192.168.1.20:5051', '123456')
      expect(pins[0]?.expected).toBeNull()
      sockets[0]?.open()
      pins[0]?.onCertificate(PIN)
      sockets[0]?.hear({ t: 'paired', token: 'tok-1' })
      sockets[0]?.hear(SNAPSHOT)
      expect(store.saved).toEqual([{ address: '192.168.1.20:5051', token: 'tok-1', pin: PIN }])
    })

    it('keeps the stored pin when the host sends a paired message on a link that was not pairing', async () => {
      const { store } = await stored()
      sockets[0]?.open()
      sockets[0]?.hear({ t: 'paired', token: 'unasked' })
      expect(store.saved).toEqual([{ address: '192.168.1.20:5051', token: 'unasked', pin: PIN }])
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('without a certificate pin'))
    })

    it('checks the stored pin, never a certificate it has not been told, on every later connection', async () => {
      vi.useFakeTimers()
      const link = make(memoryStore())
      link.pair('192.168.1.20:5051', '123456')
      sockets[0]?.open()
      pins[0]?.onCertificate(PIN)
      sockets[0]?.hear({ t: 'paired', token: 't' })
      sockets[0]?.hear(SNAPSHOT)
      sockets[0]?.drop()
      await vi.advanceTimersByTimeAsync(1100)
      // The reconnection is not a pairing: it expects the pin the pairing took, not "whatever is shown".
      expect(pins).toHaveLength(2)
      expect(pins[1]?.expected).toBe(PIN)
      link.stop()
    })

    it('stops, and opens nothing more, when the host revokes the token: the pin goes with it', async () => {
      const { link } = await stored()
      sockets[0]?.open()
      sockets[0]?.hear({ t: 'denied' })
      expect(link.getStatus().state).toBe('unpaired')
      expect(sockets).toHaveLength(1)
    })

    it('treats a pairing stored before the link was encrypted as not paired, and opens nothing', async () => {
      const store = memoryStore({ address: '192.168.1.20:5051', token: 'saved', pin: null })
      const link = make(store)
      await link.start()
      expect(sockets).toHaveLength(0)
      expect(link.getStatus()).toEqual({
        state: 'unpaired',
        address: null,
        paired: false,
        hostSim: null,
        sync: IDLE
      })
      expect(store.cleared).toBe(0)
      // Pairing then works as for a first pairing.
      link.pair('192.168.1.20:5051', '123456')
      expect(link.getStatus().state).toBe('connecting')
    })

    for (const reason of ['certificate-changed'] as const) {
      it(`says ${reason} when the connection is refused, keeps the token, and never sends it`, async () => {
        vi.useFakeTimers()
        const store = memoryStore({ address: '192.168.1.20:5051', token: 'saved', pin: PIN })
        const link = make(store)
        await link.start()
        // The socket is refused at the handshake, so it never opens: nothing is sent, and it closes.
        pins[0]?.onRefused(reason)
        sockets[0]?.drop()
        expect(link.getStatus().state).toBe(reason)
        expect(statuses.at(-1)?.state).toBe(reason)
        expect(sockets[0]?.sent).toEqual([])
        expect(store.cleared).toBe(0)
        // It keeps trying, and the state holds while each try is refused.
        await vi.advanceTimersByTimeAsync(1100)
        expect(sockets).toHaveLength(2)
        pins[1]?.onRefused(reason)
        sockets[1]?.drop()
        expect(link.getStatus().state).toBe(reason)
        expect(sockets[1]?.sent).toEqual([])
        // A connection that succeeds clears it.
        await vi.advanceTimersByTimeAsync(2100)
        expect(sockets).toHaveLength(3)
        sockets[2]?.open()
        sockets[2]?.hear({ t: 'snapshot', topics: {}, flight: null })
        expect(link.getStatus().state).toBe('connected')
        expect(sockets[2]?.sent[0]).toEqual({
          t: 'hello',
          token: 'saved',
          syncVersion: SYNC_PROTOCOL_VERSION
        })
        link.stop()
      })

      it(`pairing again or forgetting clears ${reason}`, async () => {
        const { link } = await stored()
        pins[0]?.onRefused(reason)
        expect(link.getStatus().state).toBe(reason)
        link.pair('192.168.1.20:5051', '123456')
        expect(link.getStatus().state).toBe('connecting')
        pins[1]?.onRefused(reason)
        expect(link.getStatus().state).toBe(reason)
        link.forget()
        expect(link.getStatus().state).toBe('unpaired')
      })
    }
  })

  it('forgets a token the host no longer accepts', async () => {
    const store = memoryStore({ address: '192.168.1.20:5051', token: 'revoked', pin: PIN })
    const link = make(store)
    await link.start()
    sockets[0]?.open()
    sockets[0]?.hear({ t: 'denied' })
    expect(store.cleared).toBe(1)
    expect(link.getStatus().state).toBe('unpaired')
  })
})
