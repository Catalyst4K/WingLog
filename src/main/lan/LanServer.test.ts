import { CLEARABLE_TOPICS } from '@shared/live'
import { createServer, request } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { createConnection, type AddressInfo } from 'node:net'
import type { TLSSocket } from 'node:tls'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { LookupRefusal } from '@shared/lan-refusal'
import { logger } from '../logging/logger'
import { LiveHub } from '../live/LiveHub'
import { hashToken } from './pairing'
import { certificatePin, makeHostCertificate } from './host-certificate'
import type { HostIdentity } from './host-identity-store'
import {
  pageSecurityPolicy,
  LAN_TOPICS,
  LanServer,
  ABUSE_FACTOR,
  MAX_PENDING_FAST,
  MAX_PENDING_SLOW,
  RATE_BURST,
  RATE_PER_SECOND,
  MAX_SOCKETS,
  TWIN_RESERVE_SOCKETS,
  MAX_BUFFERED_BYTES,
  QUERY_BACKLOG_BYTES,
  MAX_MESSAGE_BYTES,
  TWIN_MAX_MESSAGE_BYTES,
  MAX_UNAUTHENTICATED_PER_ADDRESS,
  type LanServerDeps
} from './LanServer'

vi.mock('../logging/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }))

const HOST = '127.0.0.1'

/** The sim PC's identity for these tests: made once, as the real store makes it. */
const IDENTITY: HostIdentity = (() => {
  const { keyPem, certPem, certDer } = makeHostCertificate()
  return { keyPem, certPem, pin: certificatePin(certDer), isNew: false }
})()

/** A port nothing is listening on. */
async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, HOST, resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

/** An in-memory stand-in for the lan_device table, keyed the way the real one is. */
function deviceStore() {
  const rows = new Map<string, { id: number; kind: 'screen' | 'twin' }>()
  const seen: number[] = []
  const revoked: number[] = []
  return {
    rows,
    seen,
    revoked,
    devices: {
      add: (_name: string, tokenHash: string, kind: 'screen' | 'twin' = 'screen') => {
        rows.set(tokenHash, { id: rows.size + 1, kind })
        return rows.size
      },
      // A revoked device is not found, as in the real table.
      find: (tokenHash: string) => {
        const row = rows.get(tokenHash)
        return row && !revoked.includes(row.id) ? row : null
      },
      touch: (id: number) => void seen.push(id),
      revoke: (id: number) => {
        if (revoked.includes(id)) return false
        revoked.push(id)
        return true
      },
      forget: () => undefined
    }
  }
}

/** A socket under test, remembering everything the server said to it. */
class TestClient {
  readonly received: Record<string, unknown>[] = []
  readonly ws: WebSocket
  closed = false
  /** The code the socket was closed with: 1009 is the socket's own size limit, 1005 is a plain `close()` with none. */
  closeCode: number | null = null

  constructor(url: string, headers: Record<string, string> = {}) {
    // Nothing is trusted here: the tests are about what the server does with a connection, and the twin's own certificate check has its
    // own tests (ws-socket.test.ts).
    this.ws = new WebSocket(url, { headers, rejectUnauthorized: false })
    this.ws.on('message', (data) => this.received.push(JSON.parse(data.toString())))
    this.ws.on('close', (code) => {
      this.closed = true
      this.closeCode = code
    })
    this.ws.on('error', () => undefined)
  }

  opened(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve())
      this.ws.once('error', reject)
      this.ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)))
    })
  }

  /** Stops reading, so a close from the server is never seen or answered: the socket stays open for sending. */
  ignoreClose(): void {
    this.ws.pause()
  }

  send(message: unknown): void {
    this.ws.send(typeof message === 'string' ? message : JSON.stringify(message))
  }

  async waitFor(predicate: () => boolean): Promise<void> {
    await vi.waitFor(() => expect(predicate()).toBe(true), { timeout: 2000, interval: 5 })
  }

  async message(type: string): Promise<Record<string, unknown>> {
    await this.waitFor(() => this.received.some((m) => m.t === type))
    return this.received.find((m) => m.t === type) as Record<string, unknown>
  }
}

describe('LanServer', () => {
  const open: TestClient[] = []
  let server: LanServer | null = null

  afterEach(async () => {
    for (const client of open.splice(0)) client.ws.terminate()
    await server?.stop()
    server = null
  })

  /** Starts a server on a free loopback port. */
  async function setup(overrides: Partial<LanServerDeps> = {}) {
    const hub = new LiveHub()
    const store = deviceStore()
    const ran: { name: string; args: unknown[] }[] = []
    const deps: LanServerDeps = {
      hub,
      commands: {
        'atc.setAction': (...args) => void ran.push({ name: 'atc.setAction', args }),
        'gsx.toggleMenu': (...args) => void ran.push({ name: 'gsx.toggleMenu', args }),
        // A command whose own code fails, as a bug in one would.
        'gsx.search': () => {
          throw new Error('no such gate')
        }
      },
      devices: store.devices,
      flight: () => ({ route: ['WSSS', 'EGLL'] }),
      queries: {
        echo: (...args) => args,
        later: (arg) => Promise.resolve(`later ${String(arg)}`),
        broken: () => {
          throw new Error('no')
        },
        // What a failed SimConnect connection throws: no message at all.
        noMessage: () => {
          throw new AggregateError([new Error('ECONNREFUSED')])
        },
        never: () => new Promise(() => undefined),
        // Names in the lookup table's slow lane (src/shared/lan-queries.ts).
        'navdata.refreshAirport': () => new Promise(() => undefined),
        stands: () => new Promise(() => undefined)
      },
      staticFile: (path) => (path === '/' ? { type: 'text/html', body: '<h1>WingLog</h1>' } : null),
      now: () => Date.now(),
      identity: () => Promise.resolve(IDENTITY),
      ...overrides
    }
    server = new LanServer(deps)
    const port = await freePort()
    await server.start(HOST, port)
    const url = `ws://${HOST}:${port}/live`
    const secureUrl = `wss://${HOST}:${port}/live`
    const connectTo = async (to: string, headers?: Record<string, string>) => {
      const client = new TestClient(to, { host: `${HOST}:${port}`, ...headers })
      open.push(client)
      await client.opened()
      return client
    }
    /** A socket in the clear, as a phone's page opens one. */
    const connect = (headers?: Record<string, string>) => connectTo(url, headers)
    /** A socket over TLS, as another WingLog opens one. */
    const connectTwin = (headers?: Record<string, string>) => connectTo(secureUrl, headers)
    /** Pairs a new socket with the code the PC shows; returns the socket and its token. */
    const pair = async () => {
      const { code } = server!.openPairing()
      const client = await connect()
      client.send({ t: 'pair', code, name: 'iPad' })
      const paired = await client.message('paired')
      return { client, token: paired.token as string }
    }
    /**
     * Pairs another WingLog the way it does now: a socket with no token takes the code, is told `paired` and is closed; the twin then opens a socket
     * with its token in the upgrade request and says hello.
     *
     * @returns The socket it ends on, after the snapshot, its token, and the pairing socket.
     */
    const pairTwin = async (name = 'Mac') => {
      const first = await connectTwin()
      first.send({ t: 'pair', code: server!.openPairing('twin').code, name, kind: 'twin' })
      const token = (await first.message('paired')).token as string
      await first.waitFor(() => first.closed)
      const client = await connectTwin({ authorization: `Bearer ${token}` })
      client.send({ t: 'hello', token })
      await client.message('snapshot')
      return { client, token, first }
    }
    return { server: server!, hub, store, ran, port, url, secureUrl, connect, connectTwin, pair, pairTwin }
  }

  describe('the page', () => {
    it('serves the page on the bound address and nothing else', async () => {
      const { port } = await setup()
      const get = (path: string, host = `${HOST}:${port}`, method = 'GET') =>
        new Promise<{ status: number; body: string; type?: string; referrerPolicy?: string }>(
          (resolve, reject) => {
            const req = request({ host: HOST, port, path, method, headers: { host } }, (res) => {
              let body = ''
              res.on('data', (chunk) => (body += chunk))
              res.on('end', () =>
                resolve({
                  status: res.statusCode ?? 0,
                  body,
                  type: res.headers['content-type'],
                  referrerPolicy: res.headers['referrer-policy'] as string | undefined
                })
              )
            })
            req.on('error', reject)
            req.end()
          }
        )
      expect(await get('/')).toMatchObject({ status: 200, body: '<h1>WingLog</h1>', type: 'text/html' })
      expect((await get('/')).referrerPolicy).toBe('no-referrer')
      expect((await get('/secret.js')).status).toBe(404)
      expect((await get('/', 'evil.example:80')).status).toBe(404)
      expect((await get('/', `${HOST}:${port}`, 'POST')).status).toBe(404)
    })
  })

  describe('the page security policy', () => {
    it('lets images come from the map host and the airline logo service, and fetches only from the map host and the server itself', () => {
      const policy = pageSecurityPolicy('192.168.1.5:47321')
      expect(policy).toContain(
        "img-src 'self' data: blob: https://tiles.openfreemap.org https://images.kiwi.com"
      )
      expect(policy).toContain("connect-src 'self' ws://192.168.1.5:47321 https://tiles.openfreemap.org")
      expect(policy.match(/connect-src[^;]*/)?.[0]).not.toContain('kiwi')
    })
  })

  describe('the socket door', () => {
    it('refuses a Host that is not the bound address (DNS rebinding)', async () => {
      const { url } = await setup()
      const client = new TestClient(url, { host: 'attacker.example:8765' })
      await expect(client.opened()).rejects.toThrow(/403/)
    })

    it('refuses an Origin from another site, and accepts the page served by this server', async () => {
      const { url, port } = await setup()
      const foreign = new TestClient(url, { host: `${HOST}:${port}`, origin: 'http://evil.example' })
      await expect(foreign.opened()).rejects.toThrow(/403/)
      const malformed = new TestClient(url, { host: `${HOST}:${port}`, origin: 'not a url' })
      await expect(malformed.opened()).rejects.toThrow(/403/)
      const ours = new TestClient(url, { host: `${HOST}:${port}`, origin: `http://${HOST}:${port}` })
      open.push(ours)
      await expect(ours.opened()).resolves.toBeUndefined()
    })

    it('refuses any path but /live', async () => {
      const { port } = await setup()
      const client = new TestClient(`ws://${HOST}:${port}/other`)
      await expect(client.opened()).rejects.toThrow(/404/)
    })

    it('refuses the ninth socket', async () => {
      const { connect, pair, url } = await setup()
      const { token } = await pair()
      for (let i = 1; i < MAX_SOCKETS; i++) {
        const device = await connect()
        device.send({ t: 'hello', token })
        await device.message('snapshot')
      }
      const ninth = new TestClient(url, { host: new URL(url).host })
      await expect(ninth.opened()).rejects.toThrow(/503/)
    })

    it('lets a paired twin in with its token when every slot is taken, and still refuses a phone (audit S2)', async () => {
      const { connect, connectTwin, pair, pairTwin, url } = await setup()
      const { token: phoneToken } = await pair()
      const twin = await pairTwin()
      while (server!.connectionCount < MAX_SOCKETS) {
        const device = await connect()
        device.send({ t: 'hello', token: phoneToken })
        await device.message('snapshot')
      }
      const phone = new TestClient(url, { host: new URL(url).host })
      await expect(phone.opened()).rejects.toThrow(/503/)
      // The twin's token is proved in the upgrade request, so it is let through the full house.
      const again = await connectTwin({ authorization: `Bearer ${twin.token}` })
      again.send({ t: 'hello', token: twin.token })
      await again.message('snapshot')
      expect(server!.connectionCount).toBe(MAX_SOCKETS + 1)
    })

    it('keeps the twin reserve bounded: past it even a twin with its token gets 503', async () => {
      const { connect, connectTwin, pair, pairTwin } = await setup()
      const { token: phoneToken } = await pair()
      const twin = await pairTwin()
      while (server!.connectionCount < MAX_SOCKETS) {
        const device = await connect()
        device.send({ t: 'hello', token: phoneToken })
        await device.message('snapshot')
      }
      for (let i = 0; i < TWIN_RESERVE_SOCKETS; i++)
        await connectTwin({ authorization: `Bearer ${twin.token}` })
      await expect(connectTwin({ authorization: `Bearer ${twin.token}` })).rejects.toThrow(/503/)
    })

    it('refuses a fifth socket from one address that has not paired, but not a paired device from the same address', async () => {
      const { connect, pair, url } = await setup()
      const { token } = await pair()
      for (let i = 0; i < MAX_UNAUTHENTICATED_PER_ADDRESS; i++) await connect()
      const fifth = new TestClient(url, { host: new URL(url).host })
      await expect(fifth.opened()).rejects.toThrow(/429/)
      // The paired device's own socket does not count against the limit, and closing waiting ones frees room.
      open[1].ws.terminate()
      await vi.waitFor(async () => {
        const next = new TestClient(url, { host: new URL(url).host })
        open.push(next)
        await expect(next.opened()).resolves.toBeUndefined()
      })
      expect(token).toBeTruthy()
    })

    it('closes a socket that has not paired or said hello in time', async () => {
      const { connect } = await setup({ authTimeoutMs: 40 })
      const client = await connect()
      await client.waitFor(() => client.closed)
    })

    it('closes a socket that sends more than the size limit', async () => {
      const { connect } = await setup()
      const client = await connect()
      client.send('x'.repeat(20 * 1024))
      await client.waitFor(() => client.closed)
    })
  })

  describe('the size of one frame (docs/plans/security-audit-v2.md, L12)', () => {
    const OVER = MAX_MESSAGE_BYTES + 1024

    it('cuts off an unpaired socket in the clear that sends a frame over 16 KB, before anything in it is read', async () => {
      const { server, connect } = await setup()
      const { code } = server.openPairing()
      const client = await connect()
      client.send({ t: 'pair', code, name: 'x'.repeat(OVER) })
      await client.waitFor(() => client.closed)
      // The socket's own limit closed it (1009, message too big), so the frame was never buffered whole, let alone handled.
      expect(client.closeCode).toBe(1009)
      expect(client.received).toEqual([])
      expect(server.pairingOpen()).toBe(true)
    })

    it('cuts off a paired phone in the clear that sends a frame over 16 KB', async () => {
      const { pair } = await setup()
      const { client } = await pair()
      await client.message('snapshot')
      client.send({ t: 'query', id: 1, name: 'echo', args: ['x'.repeat(OVER)] })
      await client.waitFor(() => client.closed)
      expect(client.closeCode).toBe(1009)
      expect(client.received.some((m) => m.t === 'result')).toBe(false)
    })

    it('closes a socket with no token over TLS at 16 KB, by the limit of the server that takes pairings (close code 1009), before the frame is buffered whole', async () => {
      const { connectTwin } = await setup()
      const client = await connectTwin()
      client.send('x'.repeat(OVER))
      await client.waitFor(() => client.closed)
      expect(client.closeCode).toBe(1009)
    })

    it('accepts a frame of 3 MB from a paired twin over wss://', async () => {
      const { pairTwin } = await setup()
      const { client: twin } = await pairTwin()
      const big = 'x'.repeat(3 * 1024 * 1024)
      twin.send({ t: 'query', id: 7, name: 'echo', args: [big] })
      const result = await twin.message('result')
      expect(result.data).toEqual([big])
      expect(twin.closed).toBe(false)
    })

    it('does not buffer 4 MB from a stranger over TLS any more (audit L12): a socket with no token is cut off at 16 KB, and a twin that is paired is not', async () => {
      const { connectTwin, pairTwin } = await setup()
      const stranger = await connectTwin()
      stranger.send('x'.repeat(TWIN_MAX_MESSAGE_BYTES - 16))
      await stranger.waitFor(() => stranger.closed)
      expect(stranger.closeCode).toBe(1009)
      // A token that is not a paired twin's is refused at the upgrade, so it never gets to send a frame.
      const guess = connectTwin({ authorization: 'Bearer ' + 'a'.repeat(43) })
      await expect(guess).rejects.toThrow(/401/)
      // A paired twin's socket takes the large limit, but still not more than 4 MB.
      const { client: twin } = await pairTwin()
      twin.send('x'.repeat(TWIN_MAX_MESSAGE_BYTES + 1))
      await twin.waitFor(() => twin.closed)
      expect(twin.closeCode).toBe(1009)
    })
  })

  describe('pairing', () => {
    it('pairs with the code, hands back a token, stores only its hash and sends the snapshot', async () => {
      const { pair, store, hub } = await setup()
      hub.publish('simConnectionStatus', { state: 'connected' } as never)
      const { client, token } = await pair()
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect([...store.rows.keys()]).toEqual([hashToken(token)])
      expect(JSON.stringify([...store.rows.keys()])).not.toContain(token)
      const snapshot = await client.message('snapshot')
      expect(snapshot.flight).toEqual({ route: ['WSSS', 'EGLL'] })
    })

    it('denies a wrong code and closes the socket', async () => {
      const { server, connect, store } = await setup()
      server.openPairing()
      const client = await connect()
      client.send({ t: 'pair', code: '000000x', name: 'iPad' })
      await client.message('denied')
      await client.waitFor(() => client.closed)
      expect(store.rows.size).toBe(0)
    })

    it('denies everything when no pairing window is open', async () => {
      const { connect } = await setup()
      const client = await connect()
      client.send({ t: 'pair', code: '123456' })
      await client.message('denied')
    })

    it('closes the window after five wrong codes, so the right code no longer works', async () => {
      const { server, connect, store } = await setup()
      const { code } = server.openPairing()
      for (let i = 0; i < 5; i++) {
        const client = await connect()
        client.send({ t: 'pair', code: code === '000000' ? '111111' : '000000' })
        await client.message('denied')
      }
      const right = await connect()
      right.send({ t: 'pair', code })
      await right.message('denied')
      expect(store.rows.size).toBe(0)
    })

    it('reports whether a pairing window is open: only until its code is used', async () => {
      const { server, connect } = await setup()
      expect(server.pairingOpen()).toBe(false)
      const { code } = server.openPairing()
      expect(server.pairingOpen()).toBe(true)
      const client = await connect()
      client.send({ t: 'pair', code })
      await client.message('paired')
      expect(server.pairingOpen()).toBe(false)
    })

    describe('a twin and a second screen pair separately', () => {
      it('takes a twin only with the twin code, and records its kind', async () => {
        const store = deviceStore()
        const { server, connect, connectTwin } = await setup({ devices: store.devices })
        const screen = server.openPairing('screen')
        const twin = server.openPairing('twin')
        expect(screen.code).not.toBe(twin.code)
        expect(server.pairingOpen('screen')).toBe(true)
        expect(server.pairingOpen('twin')).toBe(true)
        // The second screen's code is no good for a device that says it is a twin.
        const wrong = await connectTwin()
        wrong.send({ t: 'pair', code: screen.code, name: 'Mac', kind: 'twin' })
        await wrong.message('denied')
        const right = await connectTwin()
        right.send({ t: 'pair', code: twin.code, name: 'WingLog on MAC', kind: 'twin' })
        await right.message('paired')
        // The pairing socket is closed once it has paired: the twin reconnects with its token.
        await right.waitFor(() => right.closed)
        expect(right.closeCode).toBe(1000)
        expect(right.received.map((m) => m.t)).toEqual(['paired'])
        expect([...store.rows.values()].map((row) => row.kind)).toEqual(['twin'])
        // The twin's window is spent; the second screen's is still open for a phone.
        expect(server.pairingOpen('twin')).toBe(false)
        expect(server.pairingOpen('screen')).toBe(true)
        const phone = await connect()
        phone.send({ t: 'pair', code: screen.code, name: 'iPad' })
        await phone.message('paired')
        expect([...store.rows.values()].map((row) => row.kind)).toEqual(['twin', 'screen'])
      })

      it('refuses to pair a kind whose switch is off, and refuses its token when the switch is turned off later', async () => {
        const store = deviceStore()
        let kinds = { screen: true, twin: true }
        const { server, connectTwin, pairTwin } = await setup({
          devices: store.devices,
          enabledKinds: () => kinds
        })
        const twin = server.openPairing('twin')
        kinds = { screen: true, twin: false }
        const refused = await connectTwin()
        refused.send({ t: 'pair', code: twin.code, name: 'Mac', kind: 'twin' })
        await refused.message('denied')
        expect(store.rows.size).toBe(0)

        kinds = { screen: true, twin: true }
        const { token } = await pairTwin()
        kinds = { screen: true, twin: false }
        // A paired twin whose switch is off is let past the upgrade (never a 401), and closed after its hello without a word: it keeps its token.
        const later = await connectTwin({ authorization: `Bearer ${token}` })
        later.send({ t: 'hello', token })
        await later.waitFor(() => later.closed)
        expect(later.received).toEqual([])
        kinds = { screen: true, twin: true }
        const back = await connectTwin({ authorization: `Bearer ${token}` })
        back.send({ t: 'hello', token })
        await back.message('snapshot')
      })

      it('drops the open connections of a kind when asked', async () => {
        const store = deviceStore()
        const { server, pairTwin } = await setup({ devices: store.devices })
        const { client: device } = await pairTwin()
        server.disconnectKind('screen')
        expect(device.closed).toBe(false)
        server.disconnectKind('twin')
        await device.waitFor(() => device.closed)
        // Closed without a message: 'denied' would make the device forget its token.
        expect(device.received.map((m) => m.t)).toEqual(['snapshot'])
      })

      it('says denied to an unknown token even while its kind is switched off, so a stranger learns nothing', async () => {
        const store = deviceStore()
        const { connect } = await setup({
          devices: store.devices,
          enabledKinds: () => ({ screen: false, twin: false })
        })
        const stranger = await connect()
        stranger.send({ t: 'hello', token: 'not-a-token' })
        await stranger.message('denied')
      })
    })

    it('uses a code once', async () => {
      const { server, pair, connect } = await setup()
      const { code } = server.openPairing()
      const first = await connect()
      first.send({ t: 'pair', code })
      await first.message('paired')
      const second = await connect()
      second.send({ t: 'pair', code })
      await second.message('denied')
      void pair
    })

    it('can be closed from the PC', async () => {
      const { server, connect } = await setup()
      const { code } = server.openPairing()
      server.closePairing()
      const client = await connect()
      client.send({ t: 'pair', code })
      await client.message('denied')
    })

    it('records a clean device name', async () => {
      const names: string[] = []
      const store = deviceStore()
      const { server, connect } = await setup({
        devices: {
          ...store.devices,
          add: (name, hash, kind) => (names.push(name), store.devices.add(name, hash, kind))
        }
      })
      const { code } = server.openPairing()
      const client = await connect()
      client.send({ t: 'pair', code, name: `Pad\n${'x'.repeat(80)}` })
      await client.message('paired')
      expect(names[0]).toHaveLength(40)
      expect(names[0]).not.toContain('\n')
    })
  })

  describe('a paired device', () => {
    it('reconnects with its token and gets the snapshot, restricted to the allowed topics', async () => {
      const { pair, connect, hub, store } = await setup()
      const { token } = await pair()
      hub.publish('simTelemetry', { latitude: 1.37 } as never)
      ;(hub as unknown as { latest: Record<string, unknown> }).latest['somethingNew'] = 'private'
      const again = await connect()
      again.send({ t: 'hello', token })
      const snapshot = await again.message('snapshot')
      const topics = snapshot.topics as Record<string, unknown>
      // What was published, and an explicit null for each topic that can be cleared and has not been (so a reconnecting computer drops what it held).
      expect(topics.simTelemetry).toEqual({ latitude: 1.37 })
      expect(topics).not.toHaveProperty('somethingNew')
      expect(
        Object.keys(topics)
          .filter((name) => name !== 'simTelemetry')
          .sort()
      ).toEqual([...CLEARABLE_TOPICS].sort())
      expect(topics.gsxRoutine).toBeNull()
      expect(store.seen).toHaveLength(1)
    })

    describe('a device that cannot take what is sent (flight 436: "device 11 reports reconnected" with nothing in either log)', () => {
      it(
        'is dropped, with a line in the log saying how much was waiting, once more than ' +
          MAX_BUFFERED_BYTES +
          ' bytes wait to be sent',
        async () => {
          const { server, pair, hub } = await setup()
          const { client } = await pair()
          await client.message('snapshot')
          vi.mocked(logger.warn).mockClear()
          // The device's socket has taken none of what was sent: 3 MB waiting, as a slow Wi-Fi link holds a large flight snapshot.
          const sockets = [...(server as unknown as { clients: Set<{ socket: object }> }).clients].map(
            (c) => c.socket
          )
          for (const socket of sockets)
            Object.defineProperty(socket, 'bufferedAmount', { value: MAX_BUFFERED_BYTES + 1 })
          hub.publish('simTelemetry', { latitude: 1 } as never)
          await client.waitFor(() => client.closed)
          const lines = vi.mocked(logger.warn).mock.calls.map((call) => String(call[0]))
          const dropped = new RegExp(`\\[lan\\] device \\d+ dropped: ${MAX_BUFFERED_BYTES + 1} bytes waiting`)
          expect(lines.some((line) => dropped.test(line))).toBe(true)
        }
      )

      it('is not dropped while what waits is under the limit', async () => {
        const { server, pair, hub } = await setup()
        const { client } = await pair()
        await client.message('snapshot')
        const sockets = [...(server as unknown as { clients: Set<{ socket: object }> }).clients].map(
          (c) => c.socket
        )
        for (const socket of sockets)
          Object.defineProperty(socket, 'bufferedAmount', { value: MAX_BUFFERED_BYTES - 1 })
        hub.publish('simTelemetry', { latitude: 2 } as never)
        await client.waitFor(() => client.received.some((m) => m.t === 'topic'))
        expect(client.closed).toBe(false)
      })
    })

    describe('a flight with a long-haul OFP (desk test 2026-12-07 step 3: the PC dropped the Mac on each new flight)', () => {
      // Flight 449 (RKSI to EGLL) was sent with its whole OFP, 3,247,285 bytes, and main.log said 3,247,811 were waiting when the Mac was
      // dropped. The Mac is no longer sent the OFP, but a track alone passes 1 MB: 4,400 points, about five hours of flight, is about 3 MB.
      const trackPoints = Array.from({ length: 4_400 }, () => ({ point: 'x'.repeat(662) }))
      const ofpJson = JSON.stringify({
        notams: 'x'.repeat(2_110_000),
        text: 'x'.repeat(600_000),
        navlog: 'x'.repeat(260_000)
      })

      /** A server whose flight appears when `plan()` is called, with a twin already connected. */
      async function connectedBeforeTheFlight(heartbeatMs: number) {
        let planned = false
        const context = await setup({
          heartbeatMs,
          flightKey: () => (planned ? 'flight 449' : 'none'),
          flight: () => (planned ? { flight: { flightId: 449, ofpJson }, trackPoints } : null)
        })
        const { client } = await context.pairTwin()
        vi.mocked(logger.warn).mockClear()
        return { ...context, client, plan: () => void (planned = true) }
      }

      const gotTheFlight = (client: TestClient) => client.received.some((m) => m.t === 'flight')

      it('keeps a twin that is sent it when the heartbeat notices a new flight (Dispatch, Fly)', async () => {
        const { client, plan } = await connectedBeforeTheFlight(200)

        plan()
        await client.waitFor(() => gotTheFlight(client) || client.closed)

        expect(vi.mocked(logger.warn).mock.calls.map(String)).toEqual([])
        expect(client.closed).toBe(false)
      })

      it('keeps a twin that is sent it just before the first tracked point of the flight', async () => {
        const { client, plan, hub } = await connectedBeforeTheFlight(60_000)

        plan()
        hub.publish('trackingPoint', { flightId: 449, phase: 'preflight' } as never)
        await client.waitFor(() => gotTheFlight(client) || client.closed)

        expect(vi.mocked(logger.warn).mock.calls.map(String)).toEqual([])
        expect(client.closed).toBe(false)
      })
    })

    describe('a lookup from a device that is behind with what it was sent', () => {
      /** A paired phone whose socket says this much is waiting to be sent. */
      async function waiting(bytes: number) {
        const { server, pair } = await setup()
        const { client } = await pair()
        await client.message('snapshot')
        for (const { socket } of (server as unknown as { clients: Set<{ socket: object }> }).clients)
          Object.defineProperty(socket, 'bufferedAmount', { value: bytes })
        client.send({ t: 'query', id: 1, name: 'echo', args: ['a'] })
        return client.message('result')
      }

      it('is answered busy, to be asked again a second later, so answers cannot pile up', async () => {
        expect(await waiting(QUERY_BACKLOG_BYTES + 1)).toEqual({
          t: 'result',
          id: 1,
          error: true,
          busy: true,
          retryAfterMs: 1000
        })
      })

      it('is answered as usual while no more than a sync page or so is waiting', async () => {
        expect(await waiting(QUERY_BACKLOG_BYTES)).toEqual({ t: 'result', id: 1, data: ['a'] })
      })
    })

    describe('the flight each kind of device is sent', () => {
      const ofpJson = JSON.stringify({
        general: { route: 'DCT' },
        navlog: { fix: [] },
        notams: ['one'],
        text: {}
      })
      const trimmed = JSON.stringify({ general: { route: 'DCT' }, navlog: { fix: [] } })

      /** A twin and a phone, both connected while there is a flight or before one appears. */
      async function both(plannedAtFirst: boolean) {
        let planned = plannedAtFirst
        const context = await setup({
          heartbeatMs: 200,
          flightKey: () => (planned ? 'a flight' : 'none'),
          flight: () => (planned ? { flight: { flightId: 1, ofpJson }, trackPoints: [] } : null)
        })
        const twin = (await context.pairTwin()).client
        const phone = (await context.pair()).client
        return { twin, phone, plan: () => void (planned = true) }
      }

      const ofpIn = (message: Record<string, unknown>) =>
        (message.flight as { flight: { ofpJson: string | null } }).flight.ofpJson

      it('when it connects: another WingLog gets no OFP, a phone gets the sections its pages read', async () => {
        const { twin, phone } = await both(true)

        expect(ofpIn(await twin.message('snapshot'))).toBeNull()
        expect(ofpIn(await phone.message('snapshot'))).toBe(trimmed)
      })

      it('when a new flight appears: the same', async () => {
        const { twin, phone, plan } = await both(false)
        await phone.message('snapshot')

        plan()

        expect(ofpIn(await twin.message('flight'))).toBeNull()
        expect(ofpIn(await phone.message('flight'))).toBe(trimmed)
      })
    })

    it('is denied with an unknown token, a non-string token or none', async () => {
      const { connect } = await setup()
      for (const hello of [{ t: 'hello', token: 'nope' }, { t: 'hello', token: 5 }, { t: 'hello' }]) {
        const client = await connect()
        client.send(hello)
        await client.message('denied')
        await client.waitFor(() => client.closed)
      }
    })

    it('hears every allowed topic as it is published and nothing before it has authenticated', async () => {
      const { pair, connect, hub } = await setup()
      const stranger = await connect()
      const { client } = await pair()
      await client.message('snapshot')
      hub.publish('simTelemetry', { latitude: 1 } as never)
      hub.publish('beyondAtcStatus', { state: 'ready' } as never)
      await client.waitFor(() => client.received.filter((m) => m.t === 'topic').length === 2)
      expect(client.received.filter((m) => m.t === 'topic')).toEqual([
        { t: 'topic', name: 'simTelemetry', payload: { latitude: 1 } },
        { t: 'topic', name: 'beyondAtcStatus', payload: { state: 'ready' } }
      ])
      expect(stranger.received).toEqual([])
    })

    it('tells a connected device when tracking starts, once per flight, before the first point', async () => {
      let active: unknown = null
      const { pair, hub } = await setup({ flight: () => active })
      const { client } = await pair()
      await client.message('snapshot')
      expect(client.received.find((m) => m.t === 'snapshot')).toMatchObject({ flight: null })
      active = { flight: { flightId: 7, depIcao: 'WSSS', arrIcao: 'EGLL', ofpJson: null }, trackPoints: [] }
      hub.publish('trackingPoint', { id: 1, flightId: 7 } as never)
      hub.publish('trackingPoint', { id: 2, flightId: 7 } as never)
      await client.waitFor(() => client.received.filter((m) => m.t === 'topic').length === 2)
      const kinds = client.received.slice(2).map((m) => m.t)
      expect(kinds).toEqual(['flight', 'topic', 'topic'])
      expect(client.received[2]).toEqual({ t: 'flight', flight: active })
      hub.publish('trackingPoint', { id: 3, flightId: 8 } as never)
      await client.waitFor(() => client.received.filter((m) => m.t === 'flight').length === 2)
    })

    it('does not announce a flight for points without a flight id, or other topics', async () => {
      const { pair, hub } = await setup({ flight: () => ({ flight: { flightId: 7 } }) })
      const { client } = await pair()
      await client.message('snapshot')
      hub.publish('trackingPoint', { id: 1 } as never)
      hub.publish('trackingPoint', null as never)
      hub.publish('simTelemetry', { flightId: 99 } as never)
      hub.publish('trackingPoint', { id: 2, flightId: 7 } as never)
      await client.waitFor(() => client.received.filter((m) => m.t === 'topic').length === 4)
      expect(client.received.some((m) => m.t === 'flight')).toBe(false)
    })

    it('runs a command from the table and refuses one that is not in it', async () => {
      const { pair, ran } = await setup()
      const { client } = await pair()
      client.send({ t: 'cmd', name: 'atc.setAction', args: ['Request pushback'] })
      await vi.waitFor(() => expect(ran).toEqual([{ name: 'atc.setAction', args: ['Request pushback'] }]))
      client.send({ t: 'cmd', name: 'settings.save', args: [] })
      client.send({ t: 'cmd', name: '__proto__', args: [] })
      client.send({ t: 'cmd', name: 'atc.setAction', args: [1, 2, 3] })
      await client.waitFor(() => client.received.filter((m) => m.t === 'error').length === 3)
      expect(client.received.filter((m) => m.t === 'error')).toEqual(
        Array(3).fill({ t: 'error', message: 'Not allowed' })
      )
      expect(ran).toHaveLength(1)
    })

    it('answers a lookup, including one that takes a moment, and says so when it cannot', async () => {
      const { pair } = await setup()
      const { client } = await pair()
      client.send({ t: 'query', id: 1, name: 'echo', args: [{ icao: 'WSSS' }, 'x'] })
      client.send({ t: 'query', id: 2, name: 'later', args: ['x'] })
      client.send({ t: 'query', id: 3, name: 'broken' })
      client.send({ t: 'query', id: 4, name: 'settings.save' })
      client.send({ t: 'query', id: 5, name: '__proto__' })
      client.send({ t: 'query', id: 'six', name: 'echo' })
      client.send({ t: 'query', id: 7, name: 'echo', args: 'not a list' })
      client.send({ t: 'query', id: 8, name: 'echo', args: [1, 2, 3, 4, 5, 6, 7] })
      await client.waitFor(() => client.received.filter((m) => m.t === 'result').length === 7)
      const results = client.received.filter((m) => m.t === 'result')
      expect(results).toContainEqual({ t: 'result', id: 1, data: [{ icao: 'WSSS' }, 'x'] })
      expect(results).toContainEqual({ t: 'result', id: 2, data: 'later x' })
      for (const id of [3, 4, 5]) expect(results).toContainEqual({ t: 'result', id, error: true })
      // Arguments that cannot be right are refused, not failed (step 3).
      for (const id of [7, 8]) {
        expect(results).toContainEqual({ t: 'result', id, error: true, refused: true, reason: 'invalid' })
      }
    })

    it('tells a twin, once for a burst of changes, that the PC’s database changed, and tells a second screen nothing', async () => {
      const { server, connect, pairTwin } = await setup()
      const { client: twin } = await pairTwin()
      const screen = await connect()
      screen.send({ t: 'pair', code: server.openPairing('screen').code, name: 'Phone' })
      await screen.message('paired')

      server.notifyTwins()
      server.notifyTwins()
      server.notifyTwins()
      await twin.message('sync')
      await new Promise((resolve) => setTimeout(resolve, 1200))

      expect(twin.received.filter((m) => m.t === 'sync')).toHaveLength(1)
      expect(screen.received.filter((m) => m.t === 'sync')).toHaveLength(0)
    })

    describe('a lookup the PC turns down (pre-release clean-up, step 3)', () => {
      it('answers a refusal as a refusal with its reason, a failure as a failure, and logs each once', async () => {
        vi.mocked(logger.warn).mockClear()
        const warnings = (): string[] => vi.mocked(logger.warn).mock.calls.map((call) => String(call[0]))
        const { pair } = await setup({
          queries: {
            refuses: () => {
              throw new LookupRefusal('not-planned', 'The flight is not planned')
            },
            refusesLater: () => Promise.reject(new LookupRefusal('no-flight')),
            fails: () => {
              throw new Error('disk full')
            }
          }
        })
        const { client } = await pair()
        client.send({ t: 'query', id: 1, name: 'refuses' })
        client.send({ t: 'query', id: 2, name: 'refusesLater' })
        client.send({ t: 'query', id: 3, name: 'fails' })
        await client.waitFor(() => client.received.filter((m) => m.t === 'result').length === 3)
        const results = client.received.filter((m) => m.t === 'result')
        expect(results).toContainEqual({
          t: 'result',
          id: 1,
          error: true,
          refused: true,
          reason: 'not-planned'
        })
        expect(results).toContainEqual({
          t: 'result',
          id: 2,
          error: true,
          refused: true,
          reason: 'no-flight'
        })
        expect(results).toContainEqual({ t: 'result', id: 3, error: true })
        expect(warnings().filter((line) => line.includes('lookup "refuses" failed'))).toHaveLength(1)
        expect(warnings().filter((line) => line.includes('lookup "fails" failed'))).toHaveLength(1)
      })

      it('refuses a lookup whose arguments cannot be right as invalid, and answers an unknown lookup as a plain failure', async () => {
        const { pair } = await setup()
        const { client } = await pair()
        client.send({ t: 'query', id: 1, name: 'echo', args: [1, 2, 3, 4, 5, 6, 7] })
        client.send({ t: 'query', id: 2, name: 'echo', args: 'not a list' })
        client.send({ t: 'query', id: 3, name: 'no.such.lookup', args: [] })
        await client.waitFor(() => client.received.filter((m) => m.t === 'result').length === 3)
        const results = client.received.filter((m) => m.t === 'result')
        expect(results).toContainEqual({ t: 'result', id: 1, error: true, refused: true, reason: 'invalid' })
        expect(results).toContainEqual({ t: 'result', id: 2, error: true, refused: true, reason: 'invalid' })
        expect(results).toContainEqual({ t: 'result', id: 3, error: true })
      })
    })

    describe('a lookup that needs to know which device is asking', () => {
      /** A server with one such lookup, and the calls it was given. */
      async function withDeviceLookup() {
        const calls: unknown[][] = []
        const made = await setup({
          deviceQueries: {
            'sync.pull': (deviceId, ...args) => {
              calls.push([deviceId, ...args])
              return 'a page'
            }
          }
        })
        return { ...made, calls }
      }

      it('gives a twin its own device id first, and a plain lookup nothing extra', async () => {
        const { pairTwin, calls } = await withDeviceLookup()
        const { client: device } = await pairTwin()
        device.send({ t: 'query', id: 1, name: 'sync.pull', args: ['aircraft', null] })
        device.send({ t: 'query', id: 2, name: 'echo', args: ['aircraft', null] })
        await device.waitFor(() => device.received.filter((m) => m.t === 'result').length === 2)

        expect(calls).toEqual([[expect.any(Number), 'aircraft', null]])
        const results = device.received.filter((m) => m.t === 'result')
        expect(results).toContainEqual({ t: 'result', id: 1, data: 'a page' })
        expect(results).toContainEqual({ t: 'result', id: 2, data: ['aircraft', null] })
      })

      it('does not exist for a second screen, which is refused it as for any lookup it may not ask', async () => {
        const { pair, calls } = await withDeviceLookup()
        const { client } = await pair()
        client.send({ t: 'query', id: 1, name: 'sync.pull', args: ['aircraft', null] })
        await client.waitFor(() => client.received.some((m) => m.t === 'result'))
        expect(client.received.find((m) => m.t === 'result')).toEqual({ t: 'result', id: 1, error: true })
        expect(calls).toEqual([])
      })
    })

    it('answers a quick lookup over the limit with busy and a time to wait, not with silence', async () => {
      const { pair } = await setup()
      const { client } = await pair()
      for (let id = 1; id <= MAX_PENDING_FAST + 1; id++) client.send({ t: 'query', id, name: 'never' })
      await client.waitFor(() => client.received.some((m) => m.t === 'result'))
      expect(client.received.filter((m) => m.t === 'result')).toEqual([
        { t: 'result', id: MAX_PENDING_FAST + 1, error: true, busy: true, retryAfterMs: 250 }
      ])
    })

    it('counts slow lookups apart, so two of them waiting never hold up a quick one', async () => {
      const { pair } = await setup()
      const { client } = await pair()
      client.send({ t: 'query', id: 1, name: 'navdata.refreshAirport', args: ['EGLL'] })
      client.send({ t: 'query', id: 2, name: 'stands', args: ['EGLL'] })
      client.send({ t: 'query', id: 3, name: 'stands', args: ['WSSS'] })
      client.send({ t: 'query', id: 4, name: 'echo', args: ['quick'] })
      await client.waitFor(() => client.received.filter((m) => m.t === 'result').length === 2)
      const results = client.received.filter((m) => m.t === 'result')
      expect(MAX_PENDING_SLOW).toBe(2)
      expect(results).toContainEqual({ t: 'result', id: 3, error: true, busy: true, retryAfterMs: 250 })
      expect(results).toContainEqual({ t: 'result', id: 4, data: ['quick'] })
    })

    it('ignores lookups from a socket that has not authenticated', async () => {
      const { connect } = await setup()
      const client = await connect()
      client.send({ t: 'query', id: 1, name: 'echo', args: [1] })
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(client.received).toEqual([])
    })

    it('ignores commands from a socket that has not authenticated', async () => {
      const { connect, ran } = await setup()
      const client = await connect()
      client.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
      client.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(ran).toEqual([])
    })

    it('runs track.setProcedureSelection for a phone, and refuses it to a twin, which asks track.chooseProcedures instead', async () => {
      const calls: string[] = []
      const { pair, pairTwin } = await setup({
        commands: {
          'track.setProcedureSelection': () => void calls.push('phone'),
          'gsx.toggleMenu': () => void calls.push('shared')
        }
      })
      const { client: phone } = await pair()
      phone.send({ t: 'cmd', name: 'track.setProcedureSelection', args: [{}] })
      await phone.waitFor(() => calls.length === 1)
      const { client: twin } = await pairTwin()
      twin.send({ t: 'cmd', name: 'track.setProcedureSelection', args: [{}] })
      expect((await twin.message('error')).message).toBe('Not allowed')
      // A command a twin may send still runs for it.
      twin.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
      await twin.waitFor(() => calls.length === 2)
      expect(calls).toEqual(['phone', 'shared'])
    })

    it('drops garbage without closing or throwing', async () => {
      const { pair } = await setup()
      const { client } = await pair()
      for (const junk of ['not json', '42', 'null', '[]', '{"t":"unknown"}', '{"t":5}']) client.send(junk)
      client.ws.send(Buffer.from([1, 2, 3]), { binary: true })
      client.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
      await vi.waitFor(() => expect(client.closed).toBe(false))
      expect(client.received.filter((m) => m.t === 'error')).toEqual([])
    })

    describe('the rate limit', () => {
      it('lets a burst through, then answers each message over the limit with busy and how long to wait', async () => {
        const { pair, ran } = await setup({ now: () => 1_000_000 })
        const { client } = await pair()
        for (let i = 0; i < RATE_BURST + 5; i++) client.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
        client.send({ t: 'query', id: 9, name: 'echo', args: ['x'] })
        await client.waitFor(() => client.received.some((m) => m.t === 'result'))
        // The pairing message used one of the burst.
        expect(ran.length).toBe(RATE_BURST - 1)
        const busy = client.received.filter((m) => m.t === 'error')
        expect(busy).toHaveLength(6)
        expect(busy[0]).toEqual({ t: 'error', message: 'busy', retryAfterMs: 50 })
        expect(client.received.find((m) => m.t === 'result')).toEqual({
          t: 'result',
          id: 9,
          error: true,
          busy: true,
          retryAfterMs: 50
        })
        expect(client.closed).toBe(false)
      })

      it('lets messages through again as the bucket refills', async () => {
        let now = 1_000_000
        const { pair, ran } = await setup({ now: () => now })
        const { client } = await pair()
        for (let i = 0; i < RATE_BURST; i++) client.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
        await vi.waitFor(() => expect(ran.length).toBe(RATE_BURST - 1))
        now += 500
        for (let i = 0; i < RATE_PER_SECOND; i++) client.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
        // Half a second refills half a second's worth of the rate.
        await vi.waitFor(() => expect(ran.length).toBe(RATE_BURST - 1 + RATE_PER_SECOND / 2))
      })

      it('closes a socket that keeps sending long after it was told to wait', async () => {
        const { pair } = await setup({ now: () => 1_000_000 })
        const { client } = await pair()
        for (let i = 0; i < RATE_BURST + ABUSE_FACTOR * RATE_PER_SECOND + 5; i++)
          client.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
        await client.waitFor(() => client.closed)
      })

      it('does not answer pairing or hello from a socket that is not in yet, only drops it', async () => {
        const { connect } = await setup({ now: () => 1_000_000 })
        const stranger = await connect()
        for (let i = 0; i < RATE_BURST + 5; i++) stranger.send({ t: 'hello', token: 'nope' })
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(stranger.received.filter((m) => m.t === 'error' || m.t === 'result')).toEqual([])
      })
    })

    it('is dropped at once when revoked, and its token no longer works', async () => {
      const { server, pair, connect, store } = await setup()
      const { client, token } = await pair()
      store.rows.delete(hashToken(token))
      server.disconnectDevice(1)
      await client.message('denied')
      await client.waitFor(() => client.closed)
      await vi.waitFor(() => expect(server.connectedDeviceIds.has(1)).toBe(false))
      const again = await connect()
      again.send({ t: 'hello', token })
      await again.message('denied')
    })
  })

  describe('a socket this end has closed', () => {
    it('a flooding stranger is dropped at once, its frames uncounted afterwards (security audit v2.0, A2)', async () => {
      const { connect } = await setup({ now: () => 1_000_000 })
      const stranger = await connect()
      const codes: number[] = []
      stranger.ws.on('close', (code) => codes.push(code))
      for (let i = 0; i < RATE_BURST + ABUSE_FACTOR * RATE_PER_SECOND + 5; i++)
        stranger.ws.send(Buffer.from([1]))
      // Terminated, not asked to close: a device that ignored a close would keep it open and its frames coming.
      await vi.waitFor(() => expect(codes).toEqual([1006]))
    })

    it('answers a second hello with nothing (security audit v2.0, A3)', async () => {
      const { pair, store } = await setup()
      const { client, token } = await pair()
      await client.message('snapshot')
      const touch = vi.spyOn(store.devices, 'touch')
      for (let i = 0; i < 3; i++) client.send({ t: 'hello', token })
      client.send({ t: 'query', id: 1, name: 'echo', args: [] })
      await client.message('result')
      expect(client.received.filter((m) => m.t === 'snapshot')).toHaveLength(1)
      expect(touch).not.toHaveBeenCalled()
    })

    it('has nothing it still sends acted on: a removed device, or one whose switch was turned off, gets no further command', async () => {
      for (const drop of [
        (s: LanServer) => s.disconnectDevice(1),
        (s: LanServer) => s.disconnectKind('screen')
      ]) {
        const { server, pair, ran } = await setup()
        const { client } = await pair()
        await client.message('snapshot')
        // A device that ignores the close: it stops reading, so its end never answers, and goes on sending.
        client.ignoreClose()
        drop(server)
        client.send({ t: 'cmd', name: 'atc.setAction', args: [1] })
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(ran).toEqual([])
        client.ws.terminate()
        await server.stop()
      }
    })
  })

  describe('two sides of one port (a phone in the clear, a twin over TLS)', () => {
    const warnings = (): string[] => vi.mocked(logger.warn).mock.calls.map((call) => String(call[0]))

    /** A plain HTTP or HTTPS request to the port, answering its status. */
    function get(port: number, secure: boolean): Promise<number> {
      return new Promise((resolve, reject) => {
        const make = secure ? httpsRequest : request
        const req = make(
          { host: HOST, port, path: '/', headers: { host: `${HOST}:${port}` }, rejectUnauthorized: false },
          (res) => {
            res.resume()
            resolve(res.statusCode ?? 0)
          }
        )
        req.on('error', reject)
        req.end()
      })
    }

    it('serves the page over HTTP, a phone over ws:// and a twin over wss://, all on the one port', async () => {
      const { server, port, pair, pairTwin } = await setup()
      expect(await get(port, false)).toBe(200)
      const { client } = await pair()
      await client.message('snapshot')
      await pairTwin()
      expect(server.connectionCount).toBe(2)
    })

    it('lets a twin say hello with its token over wss://', async () => {
      const { pairTwin, connectTwin } = await setup()
      const { token } = await pairTwin()
      const again = await connectTwin({ authorization: `Bearer ${token}` })
      again.send({ t: 'hello', token })
      await again.message('snapshot')
    })

    it('answers every plain request over TLS with 404: only twin sockets are served there', async () => {
      const { port } = await setup()
      expect(await get(port, true)).toBe(404)
    })

    it('shows the certificate it was given, and its pin through certificatePin', async () => {
      const { server, port } = await setup()
      expect(server.certificatePin).toBe(IDENTITY.pin)
      const shown = await new Promise<string>((resolve, reject) => {
        const req = httpsRequest({ host: HOST, port, path: '/', rejectUnauthorized: false }, (res) => {
          res.resume()
          resolve(certificatePin((res.socket as TLSSocket).getPeerCertificate().raw))
        })
        req.on('error', reject)
        req.end()
      })
      expect(shown).toBe(IDENTITY.pin)
      await server.stop()
      expect(server.certificatePin).toBeNull()
    })

    it('refuses a connection that offers only TLS 1.2 or older', async () => {
      const { secureUrl, port } = await setup()
      const old = new WebSocket(secureUrl, {
        headers: { host: `${HOST}:${port}` },
        rejectUnauthorized: false,
        maxVersion: 'TLSv1.2'
      })
      old.on('error', () => undefined)
      const opened = await new Promise<boolean>((resolve) => {
        old.once('open', () => resolve(true))
        old.once('close', () => resolve(false))
      })
      expect(opened).toBe(false)
    })

    it('denies a twin that pairs over ws:// without spending the code, and says why in the log', async () => {
      vi.mocked(logger.warn).mockClear()
      const store = deviceStore()
      const { server, connect, connectTwin } = await setup({ devices: store.devices })
      const { code } = server.openPairing('twin')
      const plain = await connect()
      plain.send({ t: 'pair', code, name: 'Mac', kind: 'twin' })
      await plain.message('denied')
      await plain.waitFor(() => plain.closed)
      expect(plain.received.map((m) => m.t)).toEqual(['denied'])
      expect(store.rows.size).toBe(0)
      expect(warnings().some((line) => line.includes('without encryption'))).toBe(true)
      // The code was neither used nor counted as a wrong guess: it still works over TLS.
      expect(server.pairingOpen('twin')).toBe(true)
      const secure = await connectTwin()
      secure.send({ t: 'pair', code, name: 'Mac', kind: 'twin' })
      await secure.message('paired')
    })

    it('refuses a twin token presented over ws:// with denied and no snapshot, logs it once without the token, and leaves the twin paired (the older-build revocation is gone)', async () => {
      vi.mocked(logger.warn).mockClear()
      const store = deviceStore()
      const { connect, connectTwin, pairTwin } = await setup({ devices: store.devices })
      const { client: secure, token } = await pairTwin()
      for (let i = 0; i < 2; i += 1) {
        const plain = await connect()
        plain.send({ t: 'hello', token })
        await plain.message('denied')
        expect(plain.received.some((m) => m.t === 'snapshot')).toBe(false)
      }
      expect(store.revoked).toEqual([])
      // Its own TLS socket is untouched, and the token still works over wss://.
      expect(secure.closed).toBe(false)
      const again = await connectTwin({ authorization: `Bearer ${token}` })
      again.send({ t: 'hello', token })
      await again.message('snapshot')
      const logged = warnings().filter((line) => line.includes('without encryption'))
      expect(logged).toHaveLength(1)
      expect(logged[0]).not.toContain(token)
    })

    it('does not revoke a phone for a token presented over wss://, nor a twin for one over wss://', async () => {
      const store = deviceStore()
      const { pair, connectTwin, pairTwin } = await setup({ devices: store.devices })
      const { token } = await pair()
      // A phone's token over wss:// is refused at the upgrade, and nothing is revoked.
      await expect(connectTwin({ authorization: `Bearer ${token}` })).rejects.toThrow(/401/)
      const { client: twin } = await pairTwin()
      expect(twin.closed).toBe(false)
      expect(store.revoked).toEqual([])
    })

    it('denies a phone that pairs or says hello over wss://', async () => {
      const store = deviceStore()
      const { server, pair, connectTwin } = await setup({ devices: store.devices })
      const { code } = server.openPairing('screen')
      const secure = await connectTwin()
      secure.send({ t: 'pair', code, name: 'iPad' })
      await secure.message('denied')
      expect(store.rows.size).toBe(0)
      expect(server.pairingOpen('screen')).toBe(true)
      const { token } = await pair()
      // A phone's hello on the pairing-only side is closed without a snapshot (and without a word: it is not a twin to tell).
      const again = await connectTwin()
      again.send({ t: 'hello', token })
      await again.waitFor(() => again.closed)
      expect(again.received.some((m) => m.t === 'snapshot')).toBe(false)
    })

    describe('the token of a twin in the upgrade request (audit L12), and the side that only pairs', () => {
      it('takes pair and nothing else on a socket with no token: a command, a lookup and a report are ignored', async () => {
        const { connectTwin, ran } = await setup()
        const stranger = await connectTwin()
        stranger.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
        stranger.send({ t: 'query', id: 1, name: 'echo', args: ['x'] })
        stranger.send({ t: 'report', code: 'x' })
        await new Promise((resolve) => setTimeout(resolve, 60))
        expect(stranger.received).toEqual([])
        expect(ran).toEqual([])
        expect(stranger.closed).toBe(false)
      })

      it('refuses a token that matches no twin at the upgrade with 401, before any frame, and logs it once a minute without the token', async () => {
        vi.mocked(logger.warn).mockClear()
        const { connectTwin } = await setup()
        const guess = 'b'.repeat(43)
        for (let i = 0; i < 3; i += 1) {
          await expect(connectTwin({ authorization: `Bearer ${guess}` })).rejects.toThrow(/401/)
        }
        const logged = warnings().filter((line) => line.includes('no twin has'))
        expect(logged).toHaveLength(1)
        expect(logged[0]).not.toContain(guess)
      })

      it('refuses a header that is not a bearer token, an empty one and an over-long one, with 401', async () => {
        const { connectTwin } = await setup()
        for (const header of [
          'Basic abc',
          'Bearer',
          'Bearer ',
          'Bearer a b',
          `Bearer ${'c'.repeat(65)}`,
          'abc'
        ]) {
          await expect(connectTwin({ authorization: header })).rejects.toThrow(/401/)
        }
      })

      it('refuses the token of a twin that was revoked at its next upgrade', async () => {
        const store = deviceStore()
        const { pairTwin, connectTwin } = await setup({ devices: store.devices })
        const { token } = await pairTwin()
        store.devices.revoke(1)
        await expect(connectTwin({ authorization: `Bearer ${token}` })).rejects.toThrow(/401/)
      })

      it('closes a twin whose hello carries another token than its upgrade request did, and one that says hello with none', async () => {
        const { pairTwin, connectTwin } = await setup()
        const { token } = await pairTwin()
        const other = await pairTwin('Other Mac')
        const mixed = await connectTwin({ authorization: `Bearer ${token}` })
        mixed.send({ t: 'hello', token: other.token })
        await mixed.waitFor(() => mixed.closed)
        expect(mixed.received.some((m) => m.t === 'snapshot')).toBe(false)
        const missing = await connectTwin({ authorization: `Bearer ${token}` })
        missing.send({ t: 'hello' })
        await missing.waitFor(() => missing.closed)
        expect(missing.received.some((m) => m.t === 'snapshot')).toBe(false)
      })

      it('does not let a twin that has not said hello do anything: its commands and lookups are ignored until then', async () => {
        const { pairTwin, connectTwin } = await setup()
        const { token } = await pairTwin()
        const early = await connectTwin({ authorization: `Bearer ${token}` })
        early.send({ t: 'query', id: 1, name: 'echo', args: ['x'] })
        await new Promise((resolve) => setTimeout(resolve, 60))
        expect(early.received).toEqual([])
      })
    })

    describe('a twin on another sync version, or on a build from before the token travelled in the upgrade request', () => {
      const withVersion = (syncVersion = 3) => ({ syncVersion })

      it('lets a twin in at another version and says which computer to update; it is cleared once the twin connects at the same version', async () => {
        const { server, pairTwin, connectTwin } = await setup(withVersion(3))
        const { token } = await pairTwin()
        expect(server.updateNeeded.size).toBe(0)
        const older = await connectTwin({ authorization: `Bearer ${token}` })
        older.send({ t: 'hello', token, syncVersion: 2 })
        await older.message('snapshot')
        expect([...server.updateNeeded.values()]).toEqual(['device'])
        const newer = await connectTwin({ authorization: `Bearer ${token}` })
        newer.send({ t: 'hello', token, syncVersion: 4 })
        await newer.message('snapshot')
        expect([...server.updateNeeded.values()]).toEqual(['sim-pc'])
        const same = await connectTwin({ authorization: `Bearer ${token}` })
        same.send({ t: 'hello', token, syncVersion: 3 })
        await same.message('snapshot')
        expect(server.updateNeeded.size).toBe(0)
      })

      it('says which computer to update when only the database version differs', async () => {
        const { server, pairTwin, connectTwin } = await setup({ ...withVersion(3), syncSchema: 500 })
        const { token } = await pairTwin()
        const say = async (syncSchema: unknown): Promise<string[]> => {
          const twin = await connectTwin({ authorization: `Bearer ${token}` })
          twin.send({ t: 'hello', token, syncVersion: 3, syncSchema })
          await twin.message('snapshot')
          return [...server.updateNeeded.values()]
        }
        expect(await say(400)).toEqual(['device'])
        expect(await say(600)).toEqual(['sim-pc'])
        expect(await say(500)).toEqual([])
        // Not said, or not a number: the protocol alone is compared.
        expect(await say(undefined)).toEqual([])
        expect(await say('400')).toEqual([])
      })

      it('ignores a version that is not a whole number, and a hello that says none', async () => {
        const { server, pairTwin, connectTwin } = await setup(withVersion(3))
        const { token } = await pairTwin()
        for (const syncVersion of ['2', 2.5, null, undefined, {}]) {
          const twin = await connectTwin({ authorization: `Bearer ${token}` })
          twin.send({ t: 'hello', token, syncVersion })
          await twin.message('snapshot')
        }
        expect(server.updateNeeded.size).toBe(0)
      })

      it('answers the hello of a paired twin that sent no token in its upgrade request by closing it without denied, marking its row, and logging once a minute', async () => {
        vi.mocked(logger.warn).mockClear()
        const store = deviceStore()
        const { server, pairTwin, connectTwin } = await setup({ devices: store.devices, ...withVersion(3) })
        const { token } = await pairTwin()
        for (let i = 0; i < 2; i += 1) {
          const old = await connectTwin()
          old.send({ t: 'hello', token })
          await old.waitFor(() => old.closed)
          expect(old.received).toEqual([])
        }
        expect([...server.updateNeeded.entries()]).toEqual([[1, 'device']])
        expect(store.revoked).toEqual([])
        const logged = warnings().filter((line) => line.includes('older WingLog'))
        expect(logged).toHaveLength(1)
        expect(logged[0]).not.toContain(token)
      })

      it('closes an unknown token the same way, with no row', async () => {
        const { server, connectTwin } = await setup(withVersion(3))
        const stranger = await connectTwin()
        stranger.send({ t: 'hello', token: 'not-a-token' })
        await stranger.waitFor(() => stranger.closed)
        expect(stranger.received).toEqual([])
        expect(server.updateNeeded.size).toBe(0)
      })
    })

    it('closes a socket that sends nothing at all, and one that starts a TLS handshake and stops', async () => {
      const { port } = await setup({ authTimeoutMs: 40 })
      const silent = createConnection({ host: HOST, port })
      const halfway = createConnection({ host: HOST, port })
      for (const socket of [silent, halfway]) socket.on('error', () => undefined)
      halfway.write(Buffer.from([0x16, 0x03, 0x01]))
      await Promise.all(
        [silent, halfway].map(
          (socket) => new Promise<void>((resolve) => socket.once('close', () => resolve()))
        )
      )
    })

    it('logs a failed handshake, but not more than once a minute', async () => {
      vi.mocked(logger.warn).mockClear()
      // A handshake that never completes ends at the handshake timeout, which is the same time as a silent socket's.
      const { port } = await setup({ authTimeoutMs: 40 })
      for (let i = 0; i < 3; i++) {
        const junk = createConnection({ host: HOST, port })
        junk.on('error', () => undefined)
        junk.write(Buffer.from([0x16, 0x03, 0x01, 0x00, 0x05]))
        await new Promise<void>((resolve) => junk.once('close', () => resolve()))
      }
      expect(warnings().filter((line) => line.includes('TLS handshake'))).toHaveLength(1)
    })

    it('leaves no socket open when it stops, whatever it was doing', async () => {
      const { server, port, pair, pairTwin } = await setup()
      await pair()
      const { client: twin } = await pairTwin()
      const waiting = createConnection({ host: HOST, port })
      const halfway = createConnection({ host: HOST, port })
      for (const socket of [waiting, halfway]) socket.on('error', () => undefined)
      halfway.write(Buffer.from([0x16, 0x03, 0x01]))
      await new Promise((resolve) => setTimeout(resolve, 30))
      const closes = [waiting, halfway].map(
        (socket) => new Promise<void>((resolve) => socket.once('close', () => resolve()))
      )
      await server.stop()
      await Promise.all(closes)
      await twin.waitFor(() => twin.closed)
      expect(server.connectionCount).toBe(0)
    })

    describe('without an identity (this computer cannot keep a key safely, or it could not be loaded)', () => {
      for (const [label, identity] of [
        ['none', () => Promise.resolve(null)],
        ['one that fails to load', () => Promise.reject(new Error('disk says no'))]
      ] as const) {
        it(`still serves phones and refuses twins: ${label}`, async () => {
          vi.mocked(logger.warn).mockClear()
          const { server, port, pair, connectTwin } = await setup({ identity })
          expect(server.certificatePin).toBeNull()
          expect(await get(port, false)).toBe(200)
          const { client } = await pair()
          await client.message('snapshot')
          server.openPairing('twin')
          await expect(connectTwin()).rejects.toThrow()
          if (label !== 'none') expect(warnings().some((line) => line.includes('identity'))).toBe(true)
          expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain('PRIVATE')
        })
      }

      it('still serves phones and refuses twins when the TLS server cannot be made from the identity (a key that will not load)', async () => {
        vi.mocked(logger.warn).mockClear()
        const broken: HostIdentity = {
          keyPem: 'not a key',
          certPem: 'not a certificate',
          pin: 'p',
          isNew: false
        }
        const { server, port, pair, connectTwin } = await setup({ identity: () => Promise.resolve(broken) })
        expect(server.listening).toBe(true)
        expect(server.certificatePin).toBeNull()
        expect(await get(port, false)).toBe(200)
        const { client } = await pair()
        await client.message('snapshot')
        await expect(connectTwin()).rejects.toThrow()
        expect(warnings().some((line) => line.includes('could not start the TLS server'))).toBe(true)
        expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain('not a key')
      })

      it('starts a server with no identity dependency at all, as before', async () => {
        const { server } = await setup({ identity: undefined })
        expect(server.listening).toBe(true)
        expect(server.certificatePin).toBeNull()
      })
    })
  })

  describe('lifecycle', () => {
    it('listens only after start and closes every socket on stop', async () => {
      const { server, pair } = await setup()
      expect(server.listening).toBe(true)
      const { client } = await pair()
      expect(server.connectionCount).toBe(1)
      await server.stop()
      expect(server.listening).toBe(false)
      await client.waitFor(() => client.closed)
      expect(server.connectionCount).toBe(0)
    })

    it('lists a paired device as connected while its socket is open, and not a socket still pairing', async () => {
      const { server, pair, connect } = await setup()
      const stranger = await connect()
      expect(server.connectedDeviceIds.size).toBe(0)
      const { client } = await pair()
      expect([...server.connectedDeviceIds]).toEqual([1])
      client.ws.close()
      await client.waitFor(() => client.closed)
      await vi.waitFor(() => expect(server.connectedDeviceIds.size).toBe(0))
      stranger.ws.close()
    })

    it('stops hearing the hub after stop', async () => {
      const { server, hub } = await setup()
      const spy = vi.spyOn(server as never, 'broadcast' as never)
      await server.stop()
      hub.publish('simTelemetry', {} as never)
      expect(spy).not.toHaveBeenCalled()
    })

    it('drops a socket that stops answering pings, and keeps one that answers', async () => {
      const { connect } = await setup({ heartbeatMs: 40 })
      const quiet = await connect()
      const answering = await connect()
      // ws answers pings by itself; make the first client unable to by stopping its automatic pong.
      ;(quiet.ws as unknown as { pong: () => void }).pong = () => undefined
      await quiet.waitFor(() => quiet.closed)
      expect(answering.closed).toBe(false)
    })

    it('sends a paired device a heartbeat each round, and nothing to one that has not paired', async () => {
      const { pair, connect } = await setup({ heartbeatMs: 30 })
      const stranger = await connect()
      const { client } = await pair()
      await client.waitFor(() => client.received.filter((m) => m.t === 'hb').length >= 2)
      expect(stranger.received.some((m) => m.t === 'hb')).toBe(false)
    })

    it('sends devices the flight again when its key changes, and not otherwise', async () => {
      let key = 'a'
      let shown: unknown = { flight: { flightId: 1 } }
      const { pair } = await setup({ heartbeatMs: 30, flightKey: () => key, flight: () => shown })
      const { client } = await pair()
      await client.message('snapshot')
      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(client.received.some((m) => m.t === 'flight')).toBe(false)
      key = 'b'
      shown = { flight: { flightId: 2 } }
      await client.waitFor(() => client.received.some((m) => m.t === 'flight'))
      expect(client.received.find((m) => m.t === 'flight')).toEqual({ t: 'flight', flight: shown })
      const count = client.received.filter((m) => m.t === 'flight').length
      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(client.received.filter((m) => m.t === 'flight')).toHaveLength(count)
    })

    it('sends a changed flight when asked to check, after the current work and not waiting for the heartbeat', async () => {
      let key = 'a'
      let shown: unknown = { flight: { flightId: 1 } }
      const { pair } = await setup({ flightKey: () => key, flight: () => shown })
      const { client } = await pair()
      await client.message('snapshot')
      const flights = () => client.received.filter((m) => m.t === 'flight')
      server!.checkFlightSoon()
      // Asked while the work that changes the flight is still going: what it ends as is what is sent.
      key = 'b'
      shown = null
      await client.waitFor(() => flights().length === 1)
      expect(flights()[0]).toEqual({ t: 'flight', flight: null })
      // Nothing changed since: asking again sends nothing. The query's answer shows the socket had its chance.
      server!.checkFlightSoon()
      client.send({ t: 'query', id: 1, name: 'echo', args: [] })
      await client.message('result')
      expect(flights()).toHaveLength(1)
    })

    it('looks at the flight once for writes made together, and again for a later one', async () => {
      const flightKey = vi.fn(() => 'a')
      await setup({ flightKey })
      server!.checkFlightSoon()
      server!.checkFlightSoon()
      server!.checkFlightSoon()
      await new Promise((resolve) => setImmediate(resolve))
      expect(flightKey).toHaveBeenCalledTimes(1)
      server!.checkFlightSoon()
      await new Promise((resolve) => setImmediate(resolve))
      expect(flightKey).toHaveBeenCalledTimes(2)
    })

    it('looks at no flight once stopped', async () => {
      const flightKey = vi.fn(() => 'a')
      await setup({ flightKey })
      server!.checkFlightSoon()
      await server!.stop()
      await new Promise((resolve) => setImmediate(resolve))
      expect(flightKey).not.toHaveBeenCalled()
    })

    it('checks the flight when a tracked point brings a new phase, not at every point, so a touchdown reaches a device before the next heartbeat', async () => {
      let key = 'a'
      let shown: unknown = { flight: { flightId: 7, actualOnUtc: null } }
      const { pair, hub } = await setup({ flightKey: () => key, flight: () => shown })
      const { client } = await pair()
      await client.message('snapshot')
      const flights = (): number => client.received.filter((m) => m.t === 'flight').length
      hub.publish('trackingPoint', { id: 1, flightId: 7, phase: 'descent' } as never)
      // The flight row changes (a touchdown), but a point of the same phase does not look at it.
      key = 'b'
      shown = { flight: { flightId: 7, actualOnUtc: '2026-01-01T01:00:00.000Z' } }
      hub.publish('trackingPoint', { id: 2, flightId: 7, phase: 'descent' } as never)
      await client.waitFor(() => client.received.filter((m) => m.t === 'topic').length === 2)
      expect(client.received.some((m) => m.t === 'flight' && m.flight === shown)).toBe(false)
      hub.publish('trackingPoint', { id: 3, flightId: 7, phase: 'landing' } as never)
      await client.waitFor(() => client.received.filter((m) => m.t === 'topic').length === 3)
      const sent = client.received.filter((m) => m.t === 'flight')
      expect(sent.at(-1)).toEqual({ t: 'flight', flight: shown })
      // The flight goes ahead of the point that brought the phase, and only once for it.
      expect(client.received.at(-1)).toMatchObject({ t: 'topic', payload: { id: 3 } })
      const count = flights()
      hub.publish('trackingPoint', { id: 4, flightId: 7, phase: 'landing' } as never)
      await client.waitFor(() => client.received.filter((m) => m.t === 'topic').length === 4)
      expect(flights()).toBe(count)
    })

    it('tells the PC when the flight shown changed, so the route built from it can be built again', async () => {
      let key = 'a'
      let changed = 0
      const { pair } = await setup({
        heartbeatMs: 30,
        flightKey: () => key,
        onFlightChanged: () => (changed += 1)
      })
      await pair()
      // A heartbeat before the device paired learns the first key and reports it, which is why this counts from here.
      const settled = changed
      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(changed).toBe(settled)
      key = 'b'
      await vi.waitFor(() => expect(changed).toBe(settled + 1))
      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(changed).toBe(settled + 1)
    })

    it('gives a connecting device the planned route in its snapshot, and each new one as it is published', async () => {
      const { pair, hub } = await setup()
      const route = { flightId: 1, revision: 1, selection: {}, waypoints: [] }
      hub.publish('plannedRoute', route as never)
      const { client } = await pair()
      const snapshot = await client.message('snapshot')
      expect((snapshot.topics as Record<string, unknown>).plannedRoute).toEqual(route)
      hub.publish('plannedRoute', { ...route, revision: 2 } as never)
      await client.waitFor(() => client.received.some((m) => m.t === 'topic' && m.name === 'plannedRoute'))
      expect(client.received.find((m) => m.t === 'topic' && m.name === 'plannedRoute')).toMatchObject({
        payload: { revision: 2 }
      })
    })

    describe('the log (docs/plans/lan-sync.md, step 4)', () => {
      const logged = (level: 'info' | 'warn'): string[] =>
        vi.mocked(logger[level]).mock.calls.map((call) => String(call[0]))

      it('writes one line a round for the messages it refused as busy, with the device and the count', async () => {
        vi.mocked(logger.warn).mockClear()
        const { pair } = await setup({ now: () => 1_000_000, heartbeatMs: 40 })
        const { client } = await pair()
        for (let i = 0; i < RATE_BURST + 7; i++) client.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
        await vi.waitFor(() => expect(logged('warn').some((l) => l.includes('refused as busy'))).toBe(true))
        const line = logged('warn').find((l) => l.includes('refused as busy'))!
        expect(line).toMatch(/^\[lan\] device 1: \d+ messages refused as busy/)
        // A quiet round writes nothing more.
        const count = logged('warn').filter((l) => l.includes('refused as busy')).length
        await new Promise((resolve) => setTimeout(resolve, 120))
        expect(logged('warn').filter((l) => l.includes('refused as busy')).length).toBe(count)
      })

      it('writes a line when it closes a socket for ignoring the wait', async () => {
        vi.mocked(logger.warn).mockClear()
        const { pair } = await setup({ now: () => 1_000_000 })
        const { client } = await pair()
        for (let i = 0; i < RATE_BURST + ABUSE_FACTOR * RATE_PER_SECOND + 5; i++)
          client.send({ t: 'cmd', name: 'gsx.toggleMenu', args: [] })
        await client.waitFor(() => client.closed)
        expect(logged('warn').some((l) => l.includes('closed for sending far more'))).toBe(true)
      })

      it('counts frames that are not JSON against the rate limit, and closes a socket that keeps sending them (audit S3)', async () => {
        const { pair } = await setup({ now: () => 1_000_000 })
        const { client } = await pair()
        for (let i = 0; i < RATE_BURST + ABUSE_FACTOR * RATE_PER_SECOND + 5; i++)
          client.send('this is not json')
        await client.waitFor(() => client.closed)
      })

      it('counts a stranger that has not even said hello, and writes the closing line once a minute across sockets (audit S4)', async () => {
        vi.mocked(logger.warn).mockClear()
        const { connect } = await setup({ now: () => 1_000_000 })
        for (let socket = 0; socket < 3; socket++) {
          const stranger = await connect()
          for (let i = 0; i < RATE_BURST + ABUSE_FACTOR * RATE_PER_SECOND + 5; i++) stranger.send('{')
          await stranger.waitFor(() => stranger.closed)
        }
        expect(logged('warn').filter((l) => l.includes('closed for sending far more'))).toHaveLength(1)
      })

      it('writes the name of a lookup it refused, made safe, and never its arguments', async () => {
        vi.mocked(logger.warn).mockClear()
        const { pair } = await setup()
        const { client } = await pair()
        client.send({ t: 'query', id: 1, name: 'steal\nthe.token', args: ['secret-value'] })
        client.send({ t: 'query', id: 2, name: 'echo', args: [1, 2, 3, 4, 5, 6, 7] })
        await client.waitFor(() => client.received.filter((m) => m.t === 'result').length === 2)
        const lines = logged('warn').join('\n')
        expect(lines).toContain('lookup refused (unknown lookup "steal?the.token")')
        expect(lines).toContain('lookup refused (bad arguments "echo")')
        expect(lines).not.toContain('secret-value')
      })

      it('writes one line a minute for lookups refused or failed, however many a device sends (security audit v2.0, A6)', async () => {
        vi.mocked(logger.warn).mockClear()
        const { pair } = await setup({ now: () => 1_000_000 })
        const { client } = await pair()
        for (let id = 1; id <= 3; id++) client.send({ t: 'query', id, name: `made.up.${id}` })
        for (let id = 4; id <= 6; id++) client.send({ t: 'query', id, name: 'broken' })
        await client.waitFor(() => client.received.filter((m) => m.t === 'result').length === 6)
        expect(logged('warn').filter((l) => l.includes('lookup refused'))).toHaveLength(1)
        expect(logged('warn').filter((l) => l.includes('lookup "broken" failed'))).toHaveLength(1)
      })

      it('writes the name and the reason when a lookup fails, and how long a slow one took', async () => {
        vi.mocked(logger.warn).mockClear()
        vi.mocked(logger.info).mockClear()
        let t = 0
        const { pair } = await setup({ now: () => (t += 2500) })
        const { client } = await pair()
        client.send({ t: 'query', id: 1, name: 'broken' })
        client.send({ t: 'query', id: 2, name: 'later', args: ['x'] })
        await client.waitFor(() => client.received.filter((m) => m.t === 'result').length === 2)
        expect(logged('warn')).toContain('[lan] lookup "broken" failed: Error: no')
        expect(logged('info').some((l) => /^\[lan\] lookup "later" took \d+ ms$/.test(l))).toBe(true)
      })

      it('names the error when it has no message, so a failed sim fetch does not log as a blank', async () => {
        vi.mocked(logger.warn).mockClear()
        const { pair } = await setup()
        const { client } = await pair()
        client.send({ t: 'query', id: 1, name: 'noMessage' })
        await client.waitFor(() => client.received.some((m) => m.t === 'result'))
        expect(logged('warn')).toContain('[lan] lookup "noMessage" failed: AggregateError')
      })

      it('writes what a device reports, from the fixed list only, and the same one at most once a minute', async () => {
        vi.mocked(logger.warn).mockClear()
        let now = 1_000_000
        const { pair } = await setup({ now: () => now })
        const { client } = await pair()
        const report = (code: unknown): void => client.send({ t: 'report', code })
        report('selection-unconfirmed')
        report('selection-unconfirmed')
        report('query-failed:navdata.listSids')
        report('query-failed:not.a.lookup')
        report('anything I like \n [lan] fake line')
        report(42)
        await vi.waitFor(() => expect(logged('warn').filter((l) => l.includes('device 1')).length).toBe(3))
        const lines = logged('warn')
        expect(lines.filter((l) => l === '[lan] device 1 reports selection-unconfirmed')).toHaveLength(1)
        expect(lines).toContain('[lan] device 1 reports query-failed:navdata.listSids')
        // Anything else is one generic line, not the device's own words.
        expect(lines.filter((l) => l.includes('a report the PC does not know'))).toHaveLength(1)
        expect(lines.join('')).not.toContain('fake line')
        // A minute on, it is written again.
        now += 61_000
        report('selection-unconfirmed')
        await vi.waitFor(() =>
          expect(
            logged('warn').filter((l) => l === '[lan] device 1 reports selection-unconfirmed')
          ).toHaveLength(2)
        )
      })

      it('marks a twin that says it is going to sleep, drops it at once, and unmarks it when it connects again', async () => {
        const { connectTwin, pairTwin } = await setup()
        const { client, token } = await pairTwin()
        const id = [...server!.connectedDeviceIds][0]

        client.send({ t: 'asleep' })
        await client.waitFor(() => client.closed)
        expect([...server!.asleepDeviceIds]).toEqual([id])
        expect(server!.connectedDeviceIds.size).toBe(0)

        const back = await connectTwin({ Authorization: `Bearer ${token}` })
        back.send({ t: 'hello', token })
        await back.message('snapshot')
        expect(server!.asleepDeviceIds.size).toBe(0)
      })

      it('ignores that word from a socket the twin has since replaced', async () => {
        const { connectTwin, pairTwin } = await setup()
        const { client, token } = await pairTwin()
        const newer = await connectTwin({ Authorization: `Bearer ${token}` })
        newer.send({ t: 'hello', token })
        await newer.message('snapshot')

        client.send({ t: 'asleep' })
        client.send({ t: 'query', id: 1, name: 'echo', args: [] })
        await client.message('result')

        expect(server!.asleepDeviceIds.size).toBe(0)
        expect(newer.closed).toBe(false)
      })

      it('takes no such word from a phone', async () => {
        const { pair } = await setup()
        const { client } = await pair()

        client.send({ t: 'asleep' })
        client.send({ t: 'query', id: 1, name: 'echo', args: [] })
        await client.message('result')

        expect(server!.asleepDeviceIds.size).toBe(0)
        expect(client.closed).toBe(false)
      })

      it('writes the detail a code takes, as one line, and none for a code that takes none', async () => {
        vi.mocked(logger.warn).mockClear()
        const { pair } = await setup()
        const { client } = await pair()
        const newline = String.fromCharCode(10)
        client.send({
          t: 'report',
          code: 'script-error',
          detail: 'Uncaught Error: boom' + newline + '[lan] fake line'
        })
        client.send({ t: 'report', code: 'route-applied', detail: 'r7' })
        client.send({ t: 'report', code: 'taxi-route-applied', detail: 'not a revision' })
        client.send({ t: 'report', code: 'selection-unconfirmed', detail: 'ignored' })
        client.send({ t: 'report', code: 'reconnected' })
        await vi.waitFor(() => expect(logged('warn').filter((l) => l.includes('device 1')).length).toBe(5))
        const lines = logged('warn')
        expect(lines).toContain('[lan] device 1 reports script-error: Uncaught Error: boom [lan] fake line')
        expect(lines).toContain('[lan] device 1 reports route-applied: r7')
        expect(lines).toContain('[lan] device 1 reports taxi-route-applied')
        expect(lines).toContain('[lan] device 1 reports selection-unconfirmed')
        expect(lines).toContain('[lan] device 1 reports reconnected')
        expect(lines.some((l) => l.includes(newline))).toBe(false)
      })

      it('writes a script error again only a minute later, however different its message', async () => {
        vi.mocked(logger.warn).mockClear()
        let now = 1_000_000
        const { pair } = await setup({ now: () => now })
        const { client } = await pair()
        client.send({ t: 'report', code: 'script-error', detail: 'first' })
        client.send({ t: 'report', code: 'script-error', detail: 'second' })
        await vi.waitFor(() =>
          expect(logged('warn').some((l) => l.includes('script-error: first'))).toBe(true)
        )
        await new Promise((resolve) => setTimeout(resolve, 60))
        expect(logged('warn').some((l) => l.includes('script-error: second'))).toBe(false)
        now += 61_000
        client.send({ t: 'report', code: 'script-error', detail: 'third' })
        await vi.waitFor(() =>
          expect(logged('warn').some((l) => l.includes('script-error: third'))).toBe(true)
        )
      })

      it('says which command failed and why, once a minute, and answers the device the same whatever went wrong', async () => {
        vi.mocked(logger.warn).mockClear()
        let now = 1_000_000
        const { pair } = await setup({ now: () => now })
        const { client } = await pair()
        client.send({ t: 'cmd', name: 'gsx.search', args: ['N32'] })
        client.send({ t: 'cmd', name: 'gsx.search', args: ['N33'] })
        client.send({ t: 'cmd', name: 'not.a.command', args: [] })
        await client.waitFor(() => client.received.filter((m) => m.t === 'error').length === 3)
        expect(client.received.filter((m) => m.t === 'error')).toEqual([
          { t: 'error', message: 'Not allowed' },
          { t: 'error', message: 'Not allowed' },
          { t: 'error', message: 'Not allowed' }
        ])
        const lines = logged('warn')
        expect(
          lines.filter((l) => l === '[lan] device 1 command "gsx.search" failed: Error: no such gate')
        ).toHaveLength(1)
        expect(lines).toContain('[lan] device 1 command "not.a.command" failed: Error: Unknown command')
        now += 61_000
        client.send({ t: 'cmd', name: 'gsx.search', args: ['N34'] })
        await vi.waitFor(() =>
          expect(
            logged('warn').filter(
              (l) => l === '[lan] device 1 command "gsx.search" failed: Error: no such gate'
            )
          ).toHaveLength(2)
        )
      })

      it('writes a command name it was sent only in a safe form', async () => {
        vi.mocked(logger.warn).mockClear()
        const { pair } = await setup()
        const { client } = await pair()
        client.send({ t: 'cmd', name: 'evil' + String.fromCharCode(10) + '[lan] fake', args: [] })
        await client.waitFor(() => client.received.some((m) => m.t === 'error'))
        expect(logged('warn').some((l) => l.includes(String.fromCharCode(10)))).toBe(false)
        expect(logged('warn').some((l) => l.includes('command "evil?'))).toBe(true)
      })

      it('ignores a report from a socket that is not paired', async () => {
        vi.mocked(logger.warn).mockClear()
        const { connect } = await setup()
        const stranger = await connect()
        stranger.send({ t: 'report', code: 'route-missing' })
        await new Promise((resolve) => setTimeout(resolve, 60))
        expect(logged('warn').some((l) => l.includes('reports'))).toBe(false)
      })
    })

    it('refuses to start twice, and reports a port already in use', async () => {
      const { server, port } = await setup()
      await expect(server.start(HOST, port)).rejects.toThrow('Already listening')
      const other = new LanServer({
        hub: new LiveHub(),
        commands: {},
        devices: deviceStore().devices,
        flight: () => null,
        queries: {},
        staticFile: () => null,
        now: () => 0
      })
      await expect(other.start(HOST, port)).rejects.toThrow(/EADDRINUSE/)
      expect(other.listening).toBe(false)
    })

    it('can stop without ever starting', async () => {
      const idle = new LanServer({
        hub: new LiveHub(),
        commands: {},
        devices: deviceStore().devices,
        flight: () => null,
        queries: {},
        staticFile: () => null,
        now: () => 0
      })
      await expect(idle.stop()).resolves.toBeUndefined()
    })
  })

  it('sends only the topics on the allowlist, which is every live topic the panels use', () => {
    expect([...LAN_TOPICS].sort()).toEqual(
      [
        'beyondAtcArrival',
        'beyondAtcState',
        'beyondAtcStatus',
        'beyondAtcStepClimb',
        'beyondAtcTranscript',
        'gsxRemoteCommandBar',
        'gsxRemoteGate',
        'gsxRemoteMenu',
        'gsxRemotePrompt',
        'gsxRemoteServices',
        'gsxRemoteStatus',
        'gsxRoutine',
        'simConnectionStatus',
        'simTelemetry',
        'simTraffic',
        'storageStatus',
        'trackingPoint',
        'trackingPointsUpdated',
        'procedureSelection',
        'plannedRoute',
        'taxiRoute',
        'networkTraffic',
        'trafficLayers',
        'onlineStatus',
        'networkControllers',
        'networkAtc'
      ].sort()
    )
  })
})
