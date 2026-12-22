import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanConnection, LookupRefused, type LinkSocket, type TokenStore } from './lan-connection'
import { parseServerMessage } from './lan-server-message'

class FakeSocket implements LinkSocket {
  readyState = 0
  sent: unknown[] = []
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  send(text: string): void {
    this.sent.push(JSON.parse(text))
  }
  close(): void {
    this.closed = true
    this.onclose?.()
  }
  open(): void {
    this.readyState = 1
    this.onopen?.()
  }
  say(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
  drop(): void {
    this.onclose?.()
  }
}

function setup(token: string | null = null, syncVersion: number | null = null) {
  let stored = token
  const store: TokenStore = {
    get: () => stored,
    set: (t) => (stored = t),
    clear: () => (stored = null)
  }
  const sockets: FakeSocket[] = []
  const link = new LanConnection(
    'ws://192.168.1.136:8765/live',
    store,
    () => {
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket
    },
    "Callum's iPad",
    undefined,
    syncVersion
  )
  const states: string[] = []
  link.onState((s) => states.push(s))
  return { link, sockets, states, token: () => stored }
}

const FLIGHT = {
  flight: {
    flightId: 7,
    depIcao: 'WSSS',
    arrIcao: 'EGLL',
    flightNumber: 'SIA321',
    schedInUtc: null,
    registration: '9V-SKA',
    icaoType: 'A388',
    ofpJson: null
  },
  trackPoints: []
}

describe('LanConnection', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('waits for a code when the device has no token', () => {
    const { link, sockets, states } = setup()
    link.start()
    expect(states).toEqual(['needs-pairing'])
    expect(sockets).toHaveLength(0)
  })

  it('shows it is connecting while a code is being tried, and goes back to asking when the PC never answers', () => {
    const { link, sockets, states } = setup()
    link.start()
    link.pair('123456')
    expect(states).toEqual(['needs-pairing', 'starting'])
    sockets[0].drop()
    expect(states).toEqual(['needs-pairing', 'starting', 'needs-pairing'])
    vi.advanceTimersByTime(60_000)
    expect(sockets).toHaveLength(1)
  })

  it('tells a listener when the PC says its data changed, and reads the message', () => {
    const { link, sockets } = setup()
    link.start()
    link.pair('123456', 'twin')
    sockets[0].open()
    sockets[0].say({ t: 'paired', token: 'tok' })
    sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
    const heard = vi.fn()
    const stop = link.onSyncHint(heard)
    sockets[0].say({ t: 'sync' })
    expect(heard).toHaveBeenCalledTimes(1)
    stop()
    sockets[0].say({ t: 'sync' })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(parseServerMessage('{"t":"sync"}')).toEqual({ t: 'sync' })
  })

  it('says it is a twin when another WingLog pairs, so the host takes it with the twin code', () => {
    const { link, sockets } = setup()
    link.start()
    link.pair('123456', 'twin')
    sockets[0].open()
    expect(sockets[0].sent).toEqual([{ t: 'pair', code: '123456', name: "Callum's iPad", kind: 'twin' }])
  })

  it('pairs with the typed code, keeps the token and goes live on the snapshot', () => {
    const { link, sockets, states, token } = setup()
    link.start()
    link.pair(' 123456 ')
    sockets[0].open()
    expect(sockets[0].sent).toEqual([{ t: 'pair', code: '123456', name: "Callum's iPad" }])
    sockets[0].say({ t: 'paired', token: 'tok' })
    sockets[0].say({ t: 'snapshot', topics: { simTelemetry: { altitudeM: 1000 } }, flight: FLIGHT })
    expect(token()).toBe('tok')
    expect(states).toEqual(['needs-pairing', 'starting', 'connected'])
    expect(link.flight).toEqual(FLIGHT)
    expect(link.latest('simTelemetry')).toEqual({ altitudeM: 1000 })
  })

  it('says the code was wrong when the PC denies a pairing attempt', () => {
    const { link, sockets, states, token } = setup()
    link.start()
    link.pair('000000')
    sockets[0].open()
    sockets[0].say({ t: 'denied' })
    sockets[0].drop()
    expect(states).toEqual(['needs-pairing', 'starting', 'wrong-code'])
    expect(token()).toBeNull()
  })

  it('says hello with the stored token', () => {
    const { link, sockets } = setup('tok')
    link.start()
    sockets[0].open()
    expect(sockets[0].sent).toEqual([{ t: 'hello', token: 'tok' }])
  })

  it('says its sync version in the hello when it has one (a twin does, a phone does not), so the sim PC can show which computer to update', () => {
    const twin = setup('tok', 3)
    twin.link.start()
    twin.sockets[0].open()
    expect(twin.sockets[0].sent).toEqual([{ t: 'hello', token: 'tok', syncVersion: 3 }])
  })

  it('opens again at once with the new token when the PC closes a twin pairing socket after paired: no wait, no offline, the hello says the token', () => {
    const { link, sockets, states, token } = setup(null, 3)
    link.start()
    link.pair('123456', 'twin')
    sockets[0].open()
    sockets[0].say({ t: 'paired', token: 'new-token' })
    sockets[0].drop()
    // Not after a backoff: the next socket is already there.
    expect(sockets).toHaveLength(2)
    expect(states).toEqual(['needs-pairing', 'starting'])
    expect(token()).toBe('new-token')
    sockets[1].open()
    expect(sockets[1].sent).toEqual([{ t: 'hello', token: 'new-token', syncVersion: 3 }])
    sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
    expect(states).toEqual(['needs-pairing', 'starting', 'connected'])
    // From here a close is a dropped link, as always: offline and a retry.
    sockets[1].drop()
    expect(states.at(-1)).toBe('offline')
  })

  it('ignores a paired whose token does not have the shape of a token (it would go in a header), and keeps no token (audit S5)', () => {
    for (const bad of ['a\r\nb', 'x'.repeat(65), 'has space', '']) {
      const { link, sockets, token } = setup()
      link.start()
      link.pair('123456', 'twin')
      sockets[0].open()
      sockets[0].say({ t: 'paired', token: bad })
      expect(token()).toBeNull()
    }
  })

  it('does not open a third socket when the token is refused on the reconnect straight after pairing (audit S6)', () => {
    const { link, sockets, states, token } = setup(null, 3)
    link.start()
    link.pair('123456', 'twin')
    sockets[0].open()
    sockets[0].say({ t: 'paired', token: 'new-token' })
    sockets[0].drop()
    sockets[1].say({ t: 'denied' })
    sockets[1].drop()
    expect(sockets).toHaveLength(2)
    expect(token()).toBeNull()
    expect(states.at(-1)).toBe('needs-pairing')
  })

  it('does not reconnect again after a phone pairing that was followed by its snapshot', () => {
    const { link, sockets } = setup()
    link.start()
    link.pair('123456')
    sockets[0].open()
    sockets[0].say({ t: 'paired', token: 'tok' })
    sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
    sockets[0].drop()
    // Offline, retrying after the usual wait, not at once.
    expect(sockets).toHaveLength(1)
    vi.advanceTimersByTime(1000)
    expect(sockets).toHaveLength(2)
  })

  it('forgets a token the PC no longer knows (revoked) and asks for a code again', () => {
    const { link, sockets, states, token } = setup('tok')
    link.start()
    sockets[0].open()
    sockets[0].say({ t: 'denied' })
    expect(token()).toBeNull()
    expect(states.at(-1)).toBe('needs-pairing')
  })

  it('passes each topic to its subscribers, and the snapshot topics too', () => {
    const { link, sockets } = setup('tok')
    const seen: unknown[] = []
    const stop = link.subscribe('simTelemetry', (t) => seen.push(t))
    link.start()
    sockets[0].open()
    sockets[0].say({ t: 'snapshot', topics: { simTelemetry: { n: 1 } }, flight: null })
    sockets[0].say({ t: 'topic', name: 'simTelemetry', payload: { n: 2 } })
    stop()
    sockets[0].say({ t: 'topic', name: 'simTelemetry', payload: { n: 3 } })
    expect(seen).toEqual([{ n: 1 }, { n: 2 }])
    expect(link.latest('simTelemetry')).toEqual({ n: 3 })
  })

  it('tells flight listeners when a snapshot arrives, and forgets old topics on a new one', () => {
    const { link, sockets } = setup('tok')
    const flights: unknown[] = []
    link.onFlight((f) => flights.push(f))
    link.start()
    sockets[0].open()
    sockets[0].say({ t: 'snapshot', topics: { simTelemetry: { n: 1 } }, flight: FLIGHT })
    sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
    expect(flights).toEqual([FLIGHT, null])
    expect(link.latest('simTelemetry')).toBeUndefined()
  })

  it('swaps in a flight the PC starts tracking after the device connected, with its track', () => {
    const { link, sockets } = setup('tok')
    const flights: unknown[] = []
    link.onFlight((f) => flights.push(f))
    link.start()
    sockets[0].open()
    sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
    sockets[0].say({ t: 'flight', flight: { ...FLIGHT, trackPoints: [{ id: 1 }] } })
    expect(link.flight?.flight.flightId).toBe(7)
    expect(link.track).toEqual([{ id: 1 }])
    sockets[0].say({ t: 'topic', name: 'trackingPoint', payload: { id: 2 } })
    sockets[0].say({ t: 'topic', name: 'trackingPoint', payload: { id: 2 } })
    sockets[0].say({
      t: 'topic',
      name: 'trackingPointsUpdated',
      payload: [{ id: 2, excludedReason: 'jump' }, { id: 9 }]
    })
    // A cleanup pass sends only the points it changed: they are patched in place and the rest of the trail stays.
    expect(link.track).toEqual([{ id: 1 }, { id: 2, excludedReason: 'jump' }])
    sockets[0].say({ t: 'topic', name: 'trackingPointsUpdated', payload: [] })
    expect(link.track).toHaveLength(2)
    sockets[0].say({ t: 'flight', flight: null })
    expect(link.flight).toBeNull()
    expect(link.track).toEqual([])
    expect(flights).toHaveLength(3)
  })

  describe('lookups', () => {
    function liveLink() {
      const ctx = setup('tok')
      ctx.link.start()
      ctx.sockets[0].open()
      ctx.sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
      return ctx
    }

    it('asks the PC and resolves with its answer, matching by id', async () => {
      const { link, sockets } = liveLink()
      const first = link.query('taxi.get', 'WSSS')
      const second = link.query('airfields')
      expect(sockets[0].sent.slice(1)).toEqual([
        { t: 'query', id: 1, name: 'taxi.get', args: ['WSSS'] },
        { t: 'query', id: 2, name: 'airfields', args: [] }
      ])
      sockets[0].say({ t: 'result', id: 2, data: ['EGLL'] })
      sockets[0].say({ t: 'result', id: 1, data: [{ a: 1 }] })
      await expect(first).resolves.toEqual([{ a: 1 }])
      await expect(second).resolves.toEqual(['EGLL'])
    })

    it('sends several arguments in order', () => {
      const { link, sockets } = liveLink()
      void link.query('navdata.listSids', 'WSSS', null)
      expect(sockets[0].sent.at(-1)).toEqual({
        t: 'query',
        id: 1,
        name: 'navdata.listSids',
        args: ['WSSS', null]
      })
    })

    it('sends a command to the PC, and throws while not connected', () => {
      const { link, sockets } = liveLink()
      link.command('track.setProcedureSelection', { sidIdent: 'KAMI2A' })
      expect(sockets[0].sent.at(-1)).toEqual({
        t: 'cmd',
        name: 'track.setProcedureSelection',
        args: [{ sidIdent: 'KAMI2A' }]
      })
      const idle = setup('tok')
      expect(() => idle.link.command('gsx.toggleMenu')).toThrow('Not connected')
    })

    const sentQueries = (sockets: FakeSocket[], n = 0) =>
      sockets[n].sent.filter((m) => (m as { t: string }).t === 'query') as {
        id: number
        name: string
        args: unknown[]
      }[]

    /** Moves time on in steps, with the PC's heartbeat arriving as it does, so a long wait is not taken for a dead link. */
    const wait = (sockets: FakeSocket[], ms: number): void => {
      for (let left = ms; left > 0; left -= 5000) {
        vi.advanceTimersByTime(Math.min(5000, left))
        sockets.at(-1)?.say({ t: 'hb' })
      }
    }

    it('ignores an answer nobody asked for, and rejects while not connected', async () => {
      const idle = setup('tok')
      await expect(idle.link.query('airfields')).rejects.toThrow('Not connected')
      const { link, sockets } = liveLink()
      sockets[0].say({ t: 'result', id: 99, data: 1 })
      const asked = link.query('echo', 1)
      sockets[0].say({ t: 'result', id: 1, data: 'fine' })
      await expect(asked).resolves.toBe('fine')
    })

    describe('retrying', () => {
      beforeEach(() => void vi.spyOn(Math, 'random').mockReturnValue(1))
      afterEach(() => void vi.restoreAllMocks())

      it('asks again after a wait that doubles when the PC could not answer, and gives up after four tries', async () => {
        const { link, sockets } = liveLink()
        const asked = link.query('stands', 'WSSS')
        const outcome = asked.then(
          () => 'answered',
          (e: Error) => e.message
        )
        expect(sentQueries(sockets)).toHaveLength(1)
        sockets[0].say({ t: 'result', id: 1, error: true })
        vi.advanceTimersByTime(999)
        expect(sentQueries(sockets)).toHaveLength(1)
        vi.advanceTimersByTime(1)
        expect(sentQueries(sockets)).toHaveLength(2)
        sockets[0].say({ t: 'result', id: 2, error: true })
        vi.advanceTimersByTime(1999)
        expect(sentQueries(sockets)).toHaveLength(2)
        vi.advanceTimersByTime(1)
        expect(sentQueries(sockets)).toHaveLength(3)
        sockets[0].say({ t: 'result', id: 3, error: true })
        vi.advanceTimersByTime(4000)
        expect(sentQueries(sockets)).toHaveLength(4)
        sockets[0].say({ t: 'result', id: 4, error: true })
        expect(await outcome).toBe('The PC could not answer')
        vi.advanceTimersByTime(60_000)
        expect(sentQueries(sockets)).toHaveLength(4)
      })

      it('succeeds on a retry, and the caller never knows', async () => {
        const { link, sockets } = liveLink()
        const asked = link.query('navdata.listSids', 'WSSS', null)
        sockets[0].say({ t: 'result', id: 1, error: true })
        vi.advanceTimersByTime(1000)
        sockets[0].say({ t: 'result', id: 2, data: [{ identifier: 'KAMI2A' }] })
        await expect(asked).resolves.toEqual([{ identifier: 'KAMI2A' }])
      })

      it('waits as long as the PC says when it answers busy', () => {
        const { link, sockets } = liveLink()
        void link.query('echo', 1).catch(() => undefined)
        sockets[0].say({ t: 'result', id: 1, error: true, busy: true, retryAfterMs: 250 })
        vi.advanceTimersByTime(249)
        expect(sentQueries(sockets)).toHaveLength(1)
        vi.advanceTimersByTime(1)
        expect(sentQueries(sockets)).toHaveLength(2)
      })

      it('asks again when the PC does not answer a quick lookup in ten seconds, and gives up on the fourth', async () => {
        const { link, sockets } = liveLink()
        const outcome = link.query('airfields').then(
          () => 'answered',
          (e: Error) => e.message
        )
        vi.advanceTimersByTime(9999)
        expect(sentQueries(sockets)).toHaveLength(1)
        vi.advanceTimersByTime(1)
        vi.advanceTimersByTime(1000)
        expect(sentQueries(sockets)).toHaveLength(2)
        wait(sockets, 10_000 + 2000)
        wait(sockets, 10_000 + 4000)
        expect(sentQueries(sockets)).toHaveLength(4)
        wait(sockets, 10_000)
        expect(await outcome).toBe('The PC did not answer')
      })

      it('gives a slow lookup three minutes', () => {
        const { link, sockets } = liveLink()
        void link.query('taxi.refresh', 'EGLL').catch(() => undefined)
        wait(sockets, 179_999)
        expect(sentQueries(sockets)).toHaveLength(1)
        vi.advanceTimersByTime(1 + 1000)
        expect(sentQueries(sockets)).toHaveLength(2)
      })
    })

    it('never has more than four quick lookups out at once, and sends the rest as answers come in', async () => {
      const { link, sockets } = liveLink()
      const asked = Array.from({ length: 7 }, (_, i) => link.query('echo', i))
      expect(sentQueries(sockets)).toHaveLength(4)
      sockets[0].say({ t: 'result', id: 1, data: 'a' })
      expect(sentQueries(sockets)).toHaveLength(5)
      sockets[0].say({ t: 'result', id: 2, data: 'b' })
      sockets[0].say({ t: 'result', id: 3, data: 'c' })
      expect(sentQueries(sockets)).toHaveLength(7)
      for (const id of [4, 5, 6, 7]) sockets[0].say({ t: 'result', id, data: id })
      await expect(asked[0]).resolves.toBe('a')
      await expect(asked[6]).resolves.toBe(7)
      expect(sentQueries(sockets).map((m) => m.args[0])).toEqual([0, 1, 2, 3, 4, 5, 6])
    })

    it('keeps slow lookups in their own two slots, so they never hold up a quick one', () => {
      const { link, sockets } = liveLink()
      for (const icao of ['EGLL', 'WSSS', 'VHHH'])
        void link.query('navdata.refreshAirport', icao).catch(() => undefined)
      expect(sentQueries(sockets).map((m) => m.args[0])).toEqual(['EGLL', 'WSSS'])
      void link.query('echo', 'quick').catch(() => undefined)
      expect(sentQueries(sockets).at(-1)).toMatchObject({ name: 'echo' })
      // A slow one answered frees a slow slot.
      sockets[0].say({ t: 'result', id: 1, data: null })
      expect(sentQueries(sockets).map((m) => m.args[0])).toEqual(['EGLL', 'WSSS', 'quick', 'VHHH'])
    })

    describe('a lookup the PC refuses (pre-release clean-up, step 3)', () => {
      it('is given up on at once with the reason, not asked again after 1, 2 and 4 seconds, and not reported as a failure', async () => {
        const { link, sockets } = liveLink()
        const asked = link.query('flight.cancel', 'uuid-1')
        const outcome = asked.then(
          () => null,
          (error: unknown) => error
        )
        sockets[0].say({
          t: 'result',
          id: sentQueries(sockets)[0].id,
          error: true,
          refused: true,
          reason: 'not-planned'
        })
        const error = await outcome
        expect(error).toBeInstanceOf(LookupRefused)
        expect((error as LookupRefused).reason).toBe('not-planned')
        vi.advanceTimersByTime(30_000)
        expect(sentQueries(sockets)).toHaveLength(1)
        expect(sockets[0].sent.filter((m) => (m as { t?: string }).t === 'report')).toEqual([])
      })

      it('keeps the other lookups going, and still asks again after a failure that is not a refusal', async () => {
        const { link, sockets } = liveLink()
        const refused = link.query('flight.cancel', 'u').catch((error: unknown) => error)
        const failed = link.query('echo', 'x')
        const [first, second] = sentQueries(sockets)
        sockets[0].say({ t: 'result', id: first.id, error: true, refused: true, reason: 'invalid' })
        sockets[0].say({ t: 'result', id: second.id, error: true })
        expect(await refused).toBeInstanceOf(LookupRefused)
        vi.advanceTimersByTime(1000)
        expect(sentQueries(sockets)).toHaveLength(3)
        sockets[0].say({ t: 'result', id: sentQueries(sockets)[2].id, data: 'y' })
        await expect(failed).resolves.toBe('y')
      })
    })

    describe('when the link goes silent (pre-release clean-up, step 6)', () => {
      /** The queries a socket was sent, with their ids. */
      const queriesOn = (socket: { sent: unknown[] }) =>
        socket.sent.filter((m) => (m as { t?: string }).t === 'query') as { id: number; name: string }[]

      it('sends a sync step that was out when the link was taken as dead again on the new link, at once, without waiting out its own 3 minutes', async () => {
        const { link, sockets } = liveLink()
        const pulled = link.query('sync.pull', 'aircraft', null, { seen: null, epoch: null })
        const outcome = pulled.then(
          (data) => ({ data }),
          (error: Error) => ({ error: error.message })
        )
        expect(queriesOn(sockets[0])).toHaveLength(1)
        // Nothing is heard for 35 seconds: the watchdog takes the link as dead and opens it again.
        vi.advanceTimersByTime(40_000)
        expect(sockets).toHaveLength(2)
        sockets[1].open()
        sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
        // The step is asked again on the new link, which has not used up one of its four tries.
        expect(queriesOn(sockets[1]).map((q) => q.name)).toEqual(['sync.pull'])
        sockets[1].say({ t: 'result', id: queriesOn(sockets[1])[0].id, data: 'a page' })
        await expect(outcome).resolves.toEqual({ data: 'a page' })
      })

      it('does not hold one of the two slow slots for the old link’s lookups: a second sync step goes out on the new link at once', async () => {
        const { link, sockets } = liveLink()
        link.query('sync.pull', 'aircraft', null, {}).catch(() => undefined)
        link.query('sync.pull', 'flight', null, {}).catch(() => undefined)
        const third = link.query('sync.push', 'aircraft', []).then(
          (data) => ({ data }),
          () => null
        )
        expect(queriesOn(sockets[0])).toHaveLength(2)
        vi.advanceTimersByTime(40_000)
        sockets[1].open()
        sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
        expect(queriesOn(sockets[1]).map((q) => q.name)).toEqual(['sync.pull', 'sync.pull'])
        sockets[1].say({ t: 'result', id: queriesOn(sockets[1])[0].id, data: 1 })
        expect(queriesOn(sockets[1]).map((q) => q.name)).toEqual(['sync.pull', 'sync.pull', 'sync.push'])
        sockets[1].say({ t: 'result', id: queriesOn(sockets[1])[2].id, data: 'x' })
        await expect(third).resolves.toEqual({ data: 'x' })
      })

      it('treats a reconnect the page asks for (a phone coming back) the same way', async () => {
        const { link, sockets } = liveLink()
        link.query('sync.pull', 'aircraft', null, {}).catch(() => undefined)
        link.resume()
        expect(sockets).toHaveLength(2)
        sockets[1].open()
        sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
        expect(queriesOn(sockets[1]).map((q) => q.name)).toEqual(['sync.pull'])
      })
    })

    describe('when the link drops', () => {
      it('keeps the lookups, without using up a try, and sends them when the link is back', async () => {
        const { link, sockets } = liveLink()
        const asked = link.query('navdata.listSids', 'WSSS', null)
        const later = link.query('echo', 'x')
        expect(sentQueries(sockets)).toHaveLength(2)
        sockets[0].drop()
        vi.advanceTimersByTime(1000)
        // The page reconnects, and the PC sends its snapshot.
        sockets[1].open()
        sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
        expect(sentQueries(sockets, 1).map((m) => m.name)).toEqual(['navdata.listSids', 'echo'])
        sockets[1].say({ t: 'result', id: sentQueries(sockets, 1)[0].id, data: ['KAMI2A'] })
        sockets[1].say({ t: 'result', id: sentQueries(sockets, 1)[1].id, data: 'y' })
        await expect(asked).resolves.toEqual(['KAMI2A'])
        await expect(later).resolves.toBe('y')
      })

      it('fails them if the link stays down for as long as the page waits to call it dead', async () => {
        const { link, sockets } = liveLink()
        const asked = link.query('echo', 1)
        const failure = expect(asked).rejects.toThrow('Not connected')
        sockets[0].drop()
        vi.advanceTimersByTime(60_000)
        await failure
      })

      it('fails them at once when the page is stopped', async () => {
        const { link } = liveLink()
        const asked = link.query('echo', 1)
        const failure = expect(asked).rejects.toThrow('Not connected')
        link.stop()
        await failure
      })
    })

    describe('telling the PC what it gave up on', () => {
      beforeEach(() => void vi.spyOn(Math, 'random').mockReturnValue(1))
      afterEach(() => void vi.restoreAllMocks())

      const reports = (sockets: FakeSocket[]) =>
        sockets[0].sent.filter((m) => (m as { t: string }).t === 'report')

      it('sends a report with a fixed code when a lookup is given up on after its last try', async () => {
        const { link, sockets } = liveLink()
        const outcome = link.query('navdata.listSids', 'ZUCK', null).catch((e: Error) => e.message)
        for (let id = 1; id <= 4; id++) {
          sockets[0].say({ t: 'result', id, error: true })
          wait(sockets, 4000)
        }
        expect(await outcome).toBe('The PC could not answer')
        expect(reports(sockets)).toEqual([{ t: 'report', code: 'query-failed:navdata.listSids' }])
      })

      it('says nothing about a lookup that is not in the PC’s table, whose name the PC would refuse', async () => {
        const { link, sockets } = liveLink()
        const outcome = link.query('made.up').catch((e: Error) => e.message)
        for (let id = 1; id <= 4; id++) {
          sockets[0].say({ t: 'result', id, error: true })
          wait(sockets, 4000)
        }
        await outcome
        expect(reports(sockets)).toEqual([])
      })

      it('sends a report only while connected', () => {
        const { link, sockets } = liveLink()
        link.report('route-missing')
        expect(reports(sockets)).toEqual([{ t: 'report', code: 'route-missing' }])
        sockets[0].drop()
        link.report('route-missing')
        expect(reports(sockets)).toHaveLength(1)
        expect(() => setup('tok').link.report('route-missing')).not.toThrow()
      })

      it('sends the detail with a report when it has one, and leaves the field out when it has not', () => {
        const { link, sockets } = liveLink()
        link.report('script-error', 'Uncaught Error: boom')
        link.report('route-applied', 'r3')
        link.report('reconnected')
        expect(reports(sockets)).toEqual([
          { t: 'report', code: 'script-error', detail: 'Uncaught Error: boom' },
          { t: 'report', code: 'route-applied', detail: 'r3' },
          { t: 'report', code: 'reconnected' }
        ])
      })

      it('says it reconnected when the link comes back, not when it first connects', () => {
        const { sockets } = liveLink()
        expect(reports(sockets)).toEqual([])
        sockets[0].drop()
        vi.advanceTimersByTime(1000)
        sockets[1].open()
        sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
        const second = sockets[1].sent.filter((m) => (m as { t: string }).t === 'report')
        expect(second).toEqual([{ t: 'report', code: 'reconnected' }])
        sockets[1].drop()
        vi.advanceTimersByTime(2000)
        sockets[2].open()
        sockets[2].say({ t: 'snapshot', topics: {}, flight: null })
        expect(sockets[2].sent.filter((m) => (m as { t: string }).t === 'report')).toEqual([
          { t: 'report', code: 'reconnected' }
        ])
      })
    })

    describe('sharing and keeping answers', () => {
      it('sends one request for the same lookup asked twice, and answers both', async () => {
        const { link, sockets } = liveLink()
        const first = link.query('navdata.procedureWaypoints', 'ZUCK', 'sid', 'VILU1Z', '03L', null)
        const second = link.query('navdata.procedureWaypoints', 'ZUCK', 'sid', 'VILU1Z', '03L', null)
        expect(sentQueries(sockets)).toHaveLength(1)
        sockets[0].say({ t: 'result', id: 1, data: [{ fixIdent: 'CK403' }] })
        await expect(first).resolves.toEqual([{ fixIdent: 'CK403' }])
        await expect(second).resolves.toEqual([{ fixIdent: 'CK403' }])
      })

      it('answers a lookup it has kept without asking the PC again', async () => {
        const { link, sockets } = liveLink()
        const first = link.query('navdata.listSids', 'ZUCK', '03L')
        sockets[0].say({ t: 'result', id: 1, data: [{ identifier: 'VILU1Z' }] })
        await first
        await expect(link.query('navdata.listSids', 'ZUCK', '03L')).resolves.toEqual([
          { identifier: 'VILU1Z' }
        ])
        expect(sentQueries(sockets)).toHaveLength(1)
        // A different question is a different lookup.
        void link.query('navdata.listSids', 'ZUCK', '21R').catch(() => undefined)
        expect(sentQueries(sockets)).toHaveLength(2)
      })

      it('does not keep an empty answer, which usually means the PC has not loaded that airport yet', async () => {
        const { link, sockets } = liveLink()
        const first = link.query('navdata.listSids', 'ZUCK', null)
        sockets[0].say({ t: 'result', id: 1, data: [] })
        await first
        void link.query('navdata.listSids', 'ZUCK', null).catch(() => undefined)
        expect(sentQueries(sockets)).toHaveLength(2)
      })

      it('does not keep a failure, and does not keep what is not a read of cached data', async () => {
        const { link, sockets } = liveLink()
        const settings = link.query('settings.display')
        sockets[0].say({ t: 'result', id: 1, data: { weightUnit: 'kg' } })
        await settings
        void link.query('settings.display').catch(() => undefined)
        expect(sentQueries(sockets)).toHaveLength(2)
      })

      it('forgets what it kept about an airport when the PC has refreshed it, and only that airport', async () => {
        const { link, sockets } = liveLink()
        const ask = async (icao: string, id: number) => {
          const asked = link.query('navdata.listRunways', icao)
          sockets[0].say({ t: 'result', id, data: [{ ident: '03L' }] })
          await asked
        }
        await ask('ZUCK', 1)
        await ask('VHHH', 2)
        const refresh = link.query('navdata.refreshAirport', 'ZUCK')
        sockets[0].say({ t: 'result', id: 3, data: null })
        await refresh
        await expect(link.query('navdata.listRunways', 'VHHH')).resolves.toEqual([{ ident: '03L' }])
        expect(sentQueries(sockets)).toHaveLength(3)
        void link.query('navdata.listRunways', 'ZUCK').catch(() => undefined)
        expect(sentQueries(sockets)).toHaveLength(4)
      })

      it('forgets everything it kept when the link comes back, since the PC may have refreshed its data meanwhile', async () => {
        const { link, sockets } = liveLink()
        const first = link.query('airfields')
        sockets[0].say({ t: 'result', id: 1, data: [{ icao: 'EGLL' }] })
        await first
        sockets[0].drop()
        vi.advanceTimersByTime(1000)
        sockets[1].open()
        sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
        void link.query('airfields').catch(() => undefined)
        expect(sentQueries(sockets, 1)).toHaveLength(1)
      })
    })
  })

  it('reconnects with a growing wait after the link drops, and resets the wait once live', () => {
    const { link, sockets, states } = setup('tok')
    link.start()
    sockets[0].open()
    sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
    sockets[0].drop()
    expect(states.at(-1)).toBe('offline')
    vi.advanceTimersByTime(999)
    expect(sockets).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(sockets).toHaveLength(2)
    sockets[1].drop()
    vi.advanceTimersByTime(1999)
    expect(sockets).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(sockets).toHaveLength(3)
    sockets[2].open()
    sockets[2].say({ t: 'snapshot', topics: {}, flight: null })
    expect(states.at(-1)).toBe('connected')
    sockets[2].drop()
    vi.advanceTimersByTime(1000)
    expect(sockets).toHaveLength(4)
  })

  describe('a PC that goes quiet', () => {
    it('says so and reconnects when nothing has been heard for 35 s, and not while heartbeats arrive', () => {
      const { link, sockets, states } = setup('tok')
      link.start()
      sockets[0].open()
      sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
      for (let i = 0; i < 6; i++) {
        vi.advanceTimersByTime(10_000)
        sockets[0].say({ t: 'hb' })
      }
      expect(states).toEqual(['connected'])
      expect(sockets).toHaveLength(1)
      vi.advanceTimersByTime(40_000)
      expect(states).toEqual(['connected', 'offline'])
      expect(sockets).toHaveLength(2)
      expect(sockets[0].closed).toBe(true)
    })

    it('says why in its log: how long it heard nothing when it declared the link dead, and the close code when the socket closes', () => {
      const lines: string[] = []
      const sockets: FakeSocket[] = []
      const link = new LanConnection(
        'ws://pc/live',
        { get: () => 'tok', set: () => undefined, clear: () => undefined },
        () => {
          const socket = new FakeSocket()
          sockets.push(socket)
          return socket
        },
        'Mac',
        (line) => lines.push(line)
      )
      link.start()
      sockets[0].open()
      sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
      vi.advanceTimersByTime(40_000)
      // The watchdog gave up on the first socket: heard nothing for about 35 s, then that socket was closed by the link itself.
      expect(lines[0]).toMatch(/heard nothing from the sim PC for 3[5-9] s/)
      // A drop the PC caused (it terminated the socket): its close code is in the log.
      sockets[1].open()
      sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
      ;(sockets[1] as unknown as { onclose: (event: { code: number }) => void }).onclose({ code: 1006 })
      expect(lines.some((line) => line === 'socket closed (code 1006)')).toBe(true)
    })

    it('writes one line for a run of failed attempts while the sim PC is off: a Mac left on would fill its log', () => {
      const lines: string[] = []
      const sockets: FakeSocket[] = []
      const link = new LanConnection(
        'ws://pc/live',
        { get: () => 'tok', set: () => undefined, clear: () => undefined },
        () => {
          const socket = new FakeSocket()
          sockets.push(socket)
          return socket
        },
        'Mac',
        (line) => lines.push(line)
      )
      link.start()
      // The PC never answers: every attempt closes at once, and the link tries again, for an hour.
      for (let i = 0; i < 360; i++) {
        ;(sockets.at(-1) as unknown as { onclose: (event: { code: number }) => void }).onclose({ code: 1006 })
        vi.advanceTimersByTime(10_000)
      }
      expect(sockets.length).toBeGreaterThan(300)
      expect(lines).toEqual(['attempt closed before connected (code 1006)'])
    })

    it('writes a close that comes before the snapshot, once for each different code and reason in a row, and afresh after connecting', () => {
      const lines: string[] = []
      const sockets: FakeSocket[] = []
      const link = new LanConnection(
        'ws://pc/live',
        { get: () => 'tok', set: () => undefined, clear: () => undefined },
        () => {
          const socket = new FakeSocket()
          sockets.push(socket)
          return socket
        },
        'Mac',
        (line) => lines.push(line)
      )
      link.start()
      /** The newest socket opens, says hello and is closed before the PC's snapshot is read; the link then tries again. */
      const fail = (code: number, reason?: string): void => {
        const socket = sockets.at(-1) as unknown as { open(): void; onclose: (event: object) => void }
        socket.open()
        socket.onclose({ code, reason })
        vi.advanceTimersByTime(10_000)
      }

      fail(1006)
      fail(1006)
      fail(1006, 'Max payload size exceeded')
      fail(1006, 'Max payload size exceeded')
      fail(1009, 'too big\nsecond line')
      sockets.at(-1)!.say({ t: 'snapshot', topics: {}, flight: null })
      ;(sockets.at(-1) as unknown as { onclose: (event: object) => void }).onclose({ code: 1001 })
      vi.advanceTimersByTime(10_000)
      fail(1009, 'too big\nsecond line')
      // A line separator or a right-to-left override would fake a line, or turn one round, in a log viewer.
      fail(1008, 'ok\u2028[host-link] \u202Econnected')

      expect(lines).toEqual([
        'attempt closed before connected (code 1006)',
        'attempt closed before connected (code 1006, Max payload size exceeded)',
        'attempt closed before connected (code 1009, too big second line)',
        'socket closed (code 1001)',
        'attempt closed before connected (code 1009, too big second line)',
        'attempt closed before connected (code 1008, ok [host-link]  connected)'
      ])
    })

    it('stops watching once stopped', () => {
      const { link, sockets } = setup('tok')
      link.start()
      sockets[0].open()
      sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
      link.stop()
      vi.advanceTimersByTime(120_000)
      expect(sockets).toHaveLength(1)
    })
  })

  describe('resume (a phone coming back from a lock)', () => {
    it('replaces a socket that looks open but is dead, and is live again on the new snapshot', () => {
      const { link, sockets, states } = setup('tok')
      link.start()
      sockets[0].open()
      sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
      link.resume()
      expect(sockets).toHaveLength(2)
      expect(sockets[0].closed).toBe(true)
      expect(states).toEqual(['connected'])
      sockets[1].open()
      expect(sockets[1].sent).toEqual([{ t: 'hello', token: 'tok' }])
      sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
      expect(link.state).toBe('connected')
    })

    it('reconnects at once, without waiting out the backoff', () => {
      const { link, sockets } = setup('tok')
      link.start()
      sockets[0].drop()
      sockets[1]?.drop()
      vi.advanceTimersByTime(500)
      link.resume()
      expect(sockets.length).toBeGreaterThanOrEqual(2)
      const count = sockets.length
      vi.advanceTimersByTime(60_000)
      expect(sockets.length).toBe(count)
    })

    it('does nothing when there is no token, a code is being tried, or it was stopped', () => {
      const unpaired = setup()
      unpaired.link.start()
      unpaired.link.resume()
      expect(unpaired.sockets).toHaveLength(0)
      unpaired.link.pair('123456')
      unpaired.link.resume()
      expect(unpaired.sockets).toHaveLength(1)
      const stopped = setup('tok')
      stopped.link.start()
      stopped.link.stop()
      stopped.link.resume()
      expect(stopped.sockets).toHaveLength(1)
    })
  })

  describe('sleep and wake (a twin whose computer sleeps)', () => {
    function connectedLink() {
      const made = setup('tok')
      made.link.start()
      made.sockets[0].open()
      made.sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
      return made
    }

    it('tells the PC it is going to sleep, closes the link and opens no other while asleep', () => {
      const { link, sockets, states } = connectedLink()

      link.sleep()
      vi.advanceTimersByTime(60_000)

      expect(sockets[0].sent.at(-1)).toEqual({ t: 'asleep' })
      expect(sockets[0].closed).toBe(true)
      expect(states).toEqual(['connected', 'offline'])
      expect(sockets).toHaveLength(1)
    })

    it('connects again at once on waking, however long it slept', () => {
      const { link, sockets } = connectedLink()
      link.sleep()
      vi.setSystemTime(Date.now() + 8 * 60 * 60 * 1000)

      link.wake()

      expect(sockets).toHaveLength(2)
      sockets[1].open()
      sockets[1].say({ t: 'snapshot', topics: {}, flight: null })
      expect(link.state).toBe('connected')
    })

    it('stays closed through dark wakes, short runs with a long sleep between them', () => {
      const { link, sockets } = connectedLink()
      link.sleep()

      for (let i = 0; i < 6; i++) {
        vi.setSystemTime(Date.now() + 15 * 60_000)
        vi.advanceTimersByTime(45_000)
      }

      expect(sockets).toHaveLength(1)
    })

    it('opens the link again if the computer stays awake for two minutes and no wake was announced', () => {
      const { link, sockets } = connectedLink()
      link.sleep()
      vi.setSystemTime(Date.now() + 60 * 60_000)

      vi.advanceTimersByTime(3 * 60_000)

      expect(sockets).toHaveLength(2)
    })

    it('leaves a link alone on an unlock when the PC has just been heard from', () => {
      const { link, sockets } = connectedLink()
      vi.advanceTimersByTime(5_000)

      link.wake()

      expect(sockets).toHaveLength(1)
    })

    it('replaces a link on an unlock when nothing has been heard for a while', () => {
      const { link, sockets, states } = connectedLink()
      vi.setSystemTime(Date.now() + 20_000)

      link.wake()
      expect(states).toEqual(['connected', 'offline'])
      sockets[1].open()
      sockets[1].say({ t: 'snapshot', topics: {}, flight: null })

      expect(sockets).toHaveLength(2)
      // Connected again is a change of state, which is what makes a twin sync.
      expect(states).toEqual(['connected', 'offline', 'connected'])
    })

    it('ignores a snapshot that arrives on the socket it closed to sleep', () => {
      const { link, sockets, states } = setup('tok')
      link.start()
      sockets[0].open()

      link.sleep()
      sockets[0].say({ t: 'snapshot', topics: {}, flight: null })

      expect(states).toEqual(['offline'])
      expect(link.state).toBe('offline')
    })

    it('publishes nothing that arrives on the socket it closed to sleep', () => {
      const { link, sockets } = connectedLink()
      const heard = vi.fn()
      link.subscribe('simConnectionStatus', heard)

      link.sleep()
      sockets[0].say({ t: 'topic', topic: 'simConnectionStatus', payload: 'connected' })

      expect(heard).not.toHaveBeenCalled()
    })

    it('does nothing on sleep or wake with no token, or once stopped', () => {
      const unpaired = setup()
      unpaired.link.start()
      unpaired.link.sleep()
      unpaired.link.wake()
      expect(unpaired.sockets).toHaveLength(0)

      const stopped = connectedLink()
      stopped.link.stop()
      stopped.link.sleep()
      stopped.link.wake()
      expect(stopped.sockets).toHaveLength(1)
    })
  })

  it('never waits longer than ten seconds between attempts', () => {
    const { link, sockets } = setup('tok')
    link.start()
    for (let i = 0; i < 8; i++) {
      sockets[i].drop()
      vi.advanceTimersByTime(10_000)
    }
    const before = sockets.length
    sockets[before - 1].drop()
    vi.advanceTimersByTime(10_000)
    expect(sockets).toHaveLength(before + 1)
  })

  it('stops reconnecting once stopped', () => {
    const { link, sockets } = setup('tok')
    link.start()
    sockets[0].open()
    sockets[0].say({ t: 'snapshot', topics: {}, flight: null })
    link.stop()
    vi.advanceTimersByTime(60_000)
    expect(sockets).toHaveLength(1)
    expect(sockets[0].closed).toBe(true)
  })

  it('ignores garbage from the PC', () => {
    const { link, sockets, states } = setup('tok')
    link.start()
    sockets[0].open()
    for (const text of [
      'nope',
      '5',
      'null',
      '{"t":"unknown"}',
      '{"t":"paired"}',
      '{"t":"snapshot"}',
      '{"t":"topic"}'
    ])
      sockets[0].onmessage?.({ data: text })
    sockets[0].onmessage?.({ data: new ArrayBuffer(2) })
    sockets[0].say({ t: 'error', message: 'Not allowed' })
    expect(states).toEqual([])
    expect(link.state).toBe('starting')
  })
})

describe('parseServerMessage', () => {
  it('reads the five kinds the PC sends', () => {
    expect(parseServerMessage('{"t":"paired","token":"x"}')).toEqual({ t: 'paired', token: 'x' })
    expect(parseServerMessage('{"t":"denied"}')).toEqual({ t: 'denied' })
    expect(parseServerMessage('{"t":"error","message":"Not allowed"}')).toEqual({
      t: 'error',
      message: 'Not allowed'
    })
    expect(parseServerMessage('{"t":"snapshot","topics":{},"flight":null}')).toEqual({
      t: 'snapshot',
      topics: {},
      flight: null
    })
    expect(parseServerMessage('{"t":"topic","name":"simTelemetry","payload":1}')).toEqual({
      t: 'topic',
      name: 'simTelemetry',
      payload: 1
    })
  })

  it('reads a lookup result, and ignores one without an id', () => {
    expect(parseServerMessage('{"t":"result","id":3,"data":[1]}')).toEqual({ t: 'result', id: 3, data: [1] })
    expect(parseServerMessage('{"t":"result","id":3,"error":true}')).toEqual({
      t: 'result',
      id: 3,
      data: undefined,
      error: true
    })
    expect(parseServerMessage('{"t":"result"}')).toBeNull()
  })

  it('reads a heartbeat', () => {
    expect(parseServerMessage('{"t":"hb"}')).toEqual({ t: 'hb' })
  })

  it('reads a flight message, with none meaning no flight', () => {
    expect(parseServerMessage('{"t":"flight"}')).toEqual({ t: 'flight', flight: null })
  })

  it('treats a snapshot without a flight as having none', () => {
    expect(parseServerMessage('{"t":"snapshot","topics":{}}')).toMatchObject({ flight: null })
  })

  it('reads an error without a message as an empty one', () => {
    expect(parseServerMessage('{"t":"error"}')).toEqual({ t: 'error', message: '' })
  })
})
