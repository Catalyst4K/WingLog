import { createServer as createHttpServer, type Server as HttpServer } from 'node:http'
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https'
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import { createServer as createTlsServer, type Server as TlsServer } from 'node:tls'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer } from 'ws'
import type { LinkSocket } from '@shared/lan-connection'
import { certificatePin, makeHostCertificate } from '../lan/host-certificate'
import { openHostSocket, type SocketPin, type SocketRefusal } from './ws-socket'

vi.mock('../logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn() } }))

/** A sim PC's TLS side on loopback, recording what reached it. */
interface TestHost {
  port: number
  /** The pin of the certificate it shows. */
  pin: string
  upgrades: number
  messages: string[]
}

describe('openHostSocket', () => {
  const servers: (HttpsServer | HttpServer | TlsServer)[] = []
  afterEach(() => {
    for (const server of servers.splice(0)) {
      server.close()
      if ('closeAllConnections' in server) server.closeAllConnections()
    }
  })

  /** A TLS server with its own new certificate, serving WebSocket upgrades like the sim PC's. */
  async function tlsHost(greeting?: string): Promise<TestHost> {
    const { keyPem, certPem, certDer } = makeHostCertificate()
    const server = createHttpsServer({ key: keyPem, cert: certPem, minVersion: 'TLSv1.3' })
    const wss = new WebSocketServer({ noServer: true })
    const host: TestHost = { port: 0, pin: certificatePin(certDer), upgrades: 0, messages: [] }
    server.on('upgrade', (req, socket, head) => {
      host.upgrades += 1
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (data) => host.messages.push(String(data)))
        if (greeting !== undefined) ws.send(greeting)
      })
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    host.port = (server.address() as AddressInfo).port
    return host
  }

  /** What the pin callbacks were told. */
  function listener(expected: string | null) {
    const told: { certificates: string[]; refusals: SocketRefusal[] } = { certificates: [], refusals: [] }
    const pin: SocketPin = {
      expected,
      onCertificate: (seen) => told.certificates.push(seen),
      onRefused: (reason) => told.refusals.push(reason)
    }
    return { pin, told }
  }

  /** Opens a socket, and says whether it opened (and sends a message when it did) before it closed. */
  function open(
    url: string,
    pin: SocketPin,
    token: string | null = null
  ): Promise<{ socket: LinkSocket; opened: boolean }> {
    return new Promise((resolve) => {
      const socket = openHostSocket(url, pin, token)
      let opened = false
      socket.onopen = () => {
        opened = true
        socket.send('hello-token')
        setTimeout(() => socket.close(), 30)
      }
      socket.onclose = () => setTimeout(() => resolve({ socket, opened }), 30)
    })
  }

  it('opens to the certificate it was told to expect, and everything it sends reaches the host', async () => {
    const host = await tlsHost()
    const { pin, told } = listener(host.pin)
    const result = await open(`wss://127.0.0.1:${host.port}/live`, pin)
    expect(result.opened).toBe(true)
    expect(host.messages).toEqual(['hello-token'])
    expect(told).toEqual({ certificates: [], refusals: [] })
  })

  it('hands the close code on to the link, so the log can say who ended the connection', async () => {
    const host = await tlsHost()
    const { pin } = listener(host.pin)
    const code = await new Promise<number | undefined>((resolve) => {
      const socket = openHostSocket(`wss://127.0.0.1:${host.port}/live`, pin)
      socket.onopen = () => socket.close()
      socket.onclose = (event: { code?: number }) => resolve(event.code)
    })
    // Closed from this side with no code of its own: "no status received", 1005.
    expect(code).toBe(1005)
  })

  // Flight 456 (desk test 2026-12-07 step 3, flight 456 step 3): a 2.58 MB OFP and 674 bytes a track point pass 8 MiB at 8,637 points,
  // 08:10:34 UTC, the Mac's limit then. The PC's last line about the Mac is at 08:02:12. The OFP is no longer sent to a twin; the track is.
  it('takes the snapshot of a long flight from the sim PC: its OFP and 8,700 track points', async () => {
    const snapshot = JSON.stringify({
      t: 'snapshot',
      topics: {},
      flight: {
        flight: { ofpJson: 'x'.repeat(2_580_000) },
        trackPoints: Array.from({ length: 8_700 }, () => ({ point: 'x'.repeat(662) }))
      }
    })
    const host = await tlsHost(snapshot)
    const { pin } = listener(host.pin)

    const outcome = await new Promise<string>((resolve) => {
      const socket = openHostSocket(`wss://127.0.0.1:${host.port}/live`, pin)
      socket.onmessage = (event: { data: unknown }) => {
        resolve(`received ${String(event.data).length}`)
        socket.close()
      }
      socket.onclose = (event: { code?: number }) => resolve(`closed ${event.code}`)
    })

    expect(outcome).toBe(`received ${snapshot.length}`)
  })

  it('says why it ended a connection itself: a message over its limit is only code 1006 without the reason', async () => {
    const host = await tlsHost('x'.repeat(32 * 1024 * 1024 + 1))
    const { pin } = listener(host.pin)

    const closed = await new Promise<{ code?: number; reason?: string }>((resolve) => {
      const socket = openHostSocket(`wss://127.0.0.1:${host.port}/live`, pin)
      socket.onclose = (event: { code?: number; reason?: string }) => resolve(event)
    })

    expect(closed).toEqual({ code: 1006, reason: 'Max payload size exceeded' })
  })

  it('refuses another certificate before anything is sent: no upgrade, no message, and says the certificate changed', async () => {
    const host = await tlsHost()
    const other = await tlsHost()
    const { pin, told } = listener(other.pin)
    const result = await open(`wss://127.0.0.1:${host.port}/live`, pin)
    expect(result.opened).toBe(false)
    expect(told).toEqual({ certificates: [], refusals: ['certificate-changed'] })
    expect(host.upgrades).toBe(0)
    expect(host.messages).toEqual([])
  })

  describe('the device token in the upgrade request (audit L12)', () => {
    /** A TLS server with its own certificate that records every byte it is sent after the handshake, as a stranger would. */
    async function rawTlsHost(): Promise<{ port: number; bytes: () => string }> {
      const { keyPem, certPem } = makeHostCertificate()
      const received: Buffer[] = []
      const server = createTlsServer({ key: keyPem, cert: certPem, minVersion: 'TLSv1.3' }, (socket) => {
        socket.on('data', (chunk: Buffer) => received.push(chunk))
        socket.on('error', () => undefined)
      })
      servers.push(server)
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      return {
        port: (server.address() as AddressInfo).port,
        bytes: () => Buffer.concat(received).toString('latin1')
      }
    }

    it('never reaches a server whose certificate is not the pinned one: not one byte of the request is sent, so no Authorization header arrives', async () => {
      const token = 'secret-device-token-0123456789abcdefghijklmnop'
      const pinned = await tlsHost()
      // Several times, so a race between the pin check and the first write would show.
      for (let i = 0; i < 8; i += 1) {
        const stranger = await rawTlsHost()
        const { pin, told } = listener(pinned.pin)
        const result = await open(`wss://127.0.0.1:${stranger.port}/live`, pin, token)
        expect(result.opened).toBe(false)
        expect(told.refusals).toEqual(['certificate-changed'])
        expect(stranger.bytes()).toBe('')
        expect(stranger.bytes()).not.toContain('Authorization')
        expect(stranger.bytes()).not.toContain(token)
      }
    })

    it('sends it as Authorization: Bearer in the upgrade request once the certificate matches the pin', async () => {
      const host = await tlsHost()
      const seen: (string | undefined)[] = []
      const server = servers[servers.length - 1] as HttpsServer
      server.on('upgrade', (req) => seen.push(req.headers.authorization))
      const { pin } = listener(host.pin)
      const result = await open(`wss://127.0.0.1:${host.port}/live`, pin, 'the-token')
      expect(result.opened).toBe(true)
      expect(seen).toEqual(['Bearer the-token'])
    })

    it('sends none on a pairing connection, which has no token', async () => {
      const host = await tlsHost()
      const seen: (string | undefined)[] = []
      ;(servers[servers.length - 1] as HttpsServer).on('upgrade', (req) =>
        seen.push(req.headers.authorization)
      )
      const { pin } = listener(null)
      await open(`wss://127.0.0.1:${host.port}/live`, pin)
      expect(seen).toEqual([undefined])
    })

    it('hands a 401 at the upgrade on to the link as denied, so the token is cleared and the Mac shows Not paired, and closes the socket', async () => {
      const { keyPem, certPem, certDer } = makeHostCertificate()
      const server = createHttpsServer({ key: keyPem, cert: certPem, minVersion: 'TLSv1.3' })
      server.on('upgrade', (_req, socket) => {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        socket.destroy()
      })
      servers.push(server)
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const { port } = server.address() as AddressInfo
      const { pin } = listener(certificatePin(certDer))
      const heard: string[] = []
      let closed = false
      await new Promise<void>((resolve) => {
        const socket = openHostSocket(`wss://127.0.0.1:${port}/live`, pin, 'revoked-token')
        socket.onmessage = (event: { data: unknown }) => heard.push(String(event.data))
        socket.onclose = () => {
          closed = true
          resolve()
        }
      })
      expect(heard).toEqual(['{"t":"denied"}'])
      expect(closed).toBe(true)
    })

    it('does not say denied for any other answer to the upgrade', async () => {
      const { keyPem, certPem, certDer } = makeHostCertificate()
      const server = createHttpsServer({ key: keyPem, cert: certPem, minVersion: 'TLSv1.3' })
      server.on('upgrade', (_req, socket) => {
        socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
        socket.destroy()
      })
      servers.push(server)
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const { port } = server.address() as AddressInfo
      const { pin } = listener(certificatePin(certDer))
      const heard: string[] = []
      await new Promise<void>((resolve) => {
        const socket = openHostSocket(`wss://127.0.0.1:${port}/live`, pin, 't')
        socket.onmessage = (event: { data: unknown }) => heard.push(String(event.data))
        socket.onclose = () => resolve()
      })
      expect(heard).toEqual([])
    })
  })

  it('accepts the certificate shown on a pairing from typed text, and reports its pin', async () => {
    const host = await tlsHost()
    const { pin, told } = listener(null)
    const result = await open(`wss://127.0.0.1:${host.port}/live`, pin)
    expect(result.opened).toBe(true)
    expect(told).toEqual({ certificates: [host.pin], refusals: [] })
  })

  it('never opens to a pin that cannot match, such as an empty one: a link with nothing to check against is closed', async () => {
    const host = await tlsHost()
    const { pin, told } = listener('')
    const result = await open(`wss://127.0.0.1:${host.port}/live`, pin)
    expect(result.opened).toBe(false)
    expect(told.refusals).toEqual(['certificate-changed'])
    expect(host.messages).toEqual([])
  })

  it('treats a far end that does not speak TLS (an old sim PC on its plain port) as ordinary offline: closed, and no refusal', async () => {
    const old = createHttpServer((_req, res) => res.end('page'))
    const wss = new WebSocketServer({ noServer: true })
    old.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, () => undefined))
    servers.push(old)
    await new Promise<void>((resolve) => old.listen(0, '127.0.0.1', resolve))
    const { pin, told } = listener('x'.repeat(43))
    const result = await open(`wss://127.0.0.1:${(old.address() as AddressInfo).port}/live`, pin)
    expect(result.opened).toBe(false)
    expect(told.refusals).toEqual([])
  })

  it('treats a closed port as ordinary offline: closed, and no refusal', async () => {
    const probe = createNetServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const { port } = probe.address() as AddressInfo
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    const { pin, told } = listener('x'.repeat(43))
    const result = await open(`wss://127.0.0.1:${port}/live`, pin)
    expect(result.opened).toBe(false)
    expect(told).toEqual({ certificates: [], refusals: [] })
  })

  it('does not open to a server that offers only TLS 1.2', async () => {
    const { keyPem, certPem, certDer } = makeHostCertificate()
    const server = createHttpsServer({ key: keyPem, cert: certPem, maxVersion: 'TLSv1.2' })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { pin } = listener(certificatePin(certDer))
    const result = await open(`wss://127.0.0.1:${(server.address() as AddressInfo).port}/live`, pin)
    expect(result.opened).toBe(false)
  })

  it('never connects to or looks up a name, even one for this computer', async () => {
    const host = await tlsHost()
    for (const name of ['localhost', 'simpc.local', 'simpc']) {
      const { pin } = listener(host.pin)
      const socket = openHostSocket(`wss://${name}:${host.port}/live`, pin)
      // Closed from the start: a socket that had begun to look the name up would still be CONNECTING (0) here.
      expect(socket.readyState, name).toBe(3)
      await new Promise<void>((resolve) => {
        socket.onclose = () => resolve()
      })
    }
    expect(host.upgrades).toBe(0)
  })

  it('never starts a connection to a public address typed as a number, however it is written (review of L8)', async () => {
    for (const url of [
      'wss://8.8.8.8:5051/live',
      'wss://0x08080808:5051/live',
      'wss://134744072:5051/live',
      'wss://[2001:4860:4860::8888]:5051/live',
      'wss://[::ffff:8.8.8.8]:5051/live'
    ]) {
      const { pin, told } = listener('x'.repeat(43))
      const socket = openHostSocket(url, pin)
      // Closed from the start: a socket that had begun connecting would still be CONNECTING (0) here.
      expect(socket.readyState, url).toBe(3)
      const closed = await new Promise<boolean>((resolve) => {
        socket.onopen = () => resolve(false)
        socket.onclose = () => resolve(true)
      })
      expect(closed, url).toBe(true)
      expect(told.refusals, url).toEqual([])
    }
  })

  it('starts a connection to a private address typed as a number', () => {
    const { pin } = listener('x'.repeat(43))
    const socket = openHostSocket('wss://192.168.250.250:5051/live', pin)
    expect(socket.readyState).toBe(0)
    socket.close()
  })
})
