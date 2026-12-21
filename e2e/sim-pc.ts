/**
 * `npm run sim:pc`: a pretend sim PC on this computer, and a WingLog window paired with it, to try the features that need the simulator,
 * GSX or BeyondATC without any of them. The PC is a second, hidden WingLog replaying a recorded flight, with stand-ins for GSX and
 * BeyondATC. Both use throwaway profiles and talk only over this computer's own address, so nothing here reaches the real logbook or the
 * cloud; only the map's own pictures come from the internet. Choices: `npm run sim:pc -- --flight arrival --speed 20`.
 */
import { spawn } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { Page } from '@playwright/test'
import { FakeBeyondAtcServer, FREQUENCIES_RESPONSE, LARGE_REAL_SNAPSHOT } from './beyondatc-server'
import { FakeGsxRemoteServer } from './gsx-remote-server'
import { ScriptedGsx } from './gsx-routine-session'
import { freePort } from './lan-device'
import { launchApp, type LaunchedApp } from './launch-app'
import { FLIGHTS, seedSimPc, type ReplayFlight } from './sim-pc-seed'

const LOOPBACK = '127.0.0.1'
const DEFAULT_SPEED = 10
const MAX_SPEED = 200
/** How long the pretend GSX takes to arrive at the aircraft, and then to do the work. */
const GSX_ARRIVES_MS = 4_000
const GSX_WORKS_MS = 20_000
const CONNECT_TIMEOUT_MS = 15_000
/** How much of the recording's time at the gate is kept, and the speed that ends it. */
const KEPT_PARKED_MS = 60_000
const MOVING_MS = 2

/** What BeyondATC says each time it is asked for more, in turn. */
const CONVERSATION = [
  ['Player: Singapore 830 Super, radio check.', 'ATC: Singapore 830 Super, readability 5.'],
  [
    'Player: Singapore 830 Super, request IFR clearance.',
    'ATC: Singapore 830 Super, cleared to Shanghai as filed, squawk 4271.'
  ],
  [
    'Player: Singapore 830 Super, request push and start.',
    'ATC: Singapore 830 Super, push and start approved, face north.'
  ]
]

const HELP = `
  a  BeyondATC says something more
  d  Unplug the sim PC, or plug it back in
  w  Show or hide the sim PC's own window
  p  A link that opens the phone page in a browser
  q  Stop
`

interface Session {
  flight: ReplayFlight
  speed: number
  /** Undone last to first when the session ends. */
  closing: (() => Promise<unknown> | void)[]
}

function readOptions(): { flight: ReplayFlight; speed: number } {
  const { values } = parseArgs({ options: { flight: { type: 'string' }, speed: { type: 'string' } } })
  const flight = FLIGHTS[values.flight ?? 'hop']
  if (!flight) throw new Error(`--flight is one of: ${Object.keys(FLIGHTS).join(', ')}`)
  const speed = Number(values.speed ?? DEFAULT_SPEED)
  if (!(speed >= 1 && speed <= MAX_SPEED)) throw new Error(`--speed is from 1 to ${MAX_SPEED}`)
  return { flight, speed }
}

/** Runs one of the project's own build tools, showing its output only if it fails. */
function build(tool: string, args: string[], env: Record<string, string>): Promise<void> {
  return new Promise((done, failed) => {
    const child = spawn(join('node_modules', '.bin', tool), args, {
      env: { ...process.env, ...env },
      shell: process.platform === 'win32'
    })
    let output = ''
    child.stdout.on('data', (data: Buffer) => (output += data.toString()))
    child.stderr.on('data', (data: Buffer) => (output += data.toString()))
    child.once('error', failed)
    child.once('exit', (code) => (code === 0 ? done() : failed(new Error(`${tool} failed\n${output}`))))
  })
}

/** Builds the app into a folder of its own, so a session left open doesn't mind the checkout being rebuilt under it. */
async function buildCopy(session: Session): Promise<void> {
  const copy = mkdtempSync(join(tmpdir(), 'winglog-sim-pc-'))
  session.closing.push(() => {
    process.chdir(tmpdir())
    rmSync(copy, { recursive: true, force: true })
  })
  copyFileSync('package.json', join(copy, 'package.json'))
  for (const folder of ['node_modules', 'drizzle', 'resources', 'build']) {
    symlinkSync(resolve(folder), join(copy, folder), 'junction')
  }
  const out = join(copy, 'out')
  mkdirSync(out)
  const flags = { WINGLOG_MULTI_DEVICE: '1', WINGLOG_E2E_REPLAY_HOST_BUILD: '1', WINGLOG_CLOUD_SYNC: '0' }
  await build('electron-vite', ['build', '--outDir', out], flags)
  await build('vite', ['build', '--config', 'config/vite.lan.config.ts', '--outDir', join(out, 'lan')], {})
  process.chdir(copy)
}

interface RecordedEvent {
  tOffsetMs: number
  data?: { groundSpeedMs?: number }
}

/** Copies a recording without most of its time at the gate (16 minutes of the short hop's), so it moves soon after tracking starts. */
function trimRecording(source: string, target: string): void {
  const [header, ...lines] = readFileSync(source, 'utf8').trim().split('\n')
  const events = lines.map((line) => JSON.parse(line) as RecordedEvent)
  const moves = events.find((event) => (event.data?.groundSpeedMs ?? 0) > MOVING_MS)?.tOffsetMs ?? 0
  const from = Math.max(0, moves - KEPT_PARKED_MS)
  const kept = events.filter((event) => event.tOffsetMs >= from)
  const shifted = kept.map((event) => JSON.stringify({ ...event, tOffsetMs: event.tOffsetMs - from }))
  writeFileSync(target, [header, ...shifted, ''].join('\n'))
}

/** GSX's stand-in: whatever is asked for arrives, works and finishes by itself. */
async function startGsx(session: Session): Promise<{ server: FakeGsxRemoteServer; gsx: ScriptedGsx }> {
  const server = await FakeGsxRemoteServer.start()
  const gsx = new ScriptedGsx(server, 'EGLL/London Heathrow', 'United Kingdom')
  const timers = new Set<NodeJS.Timeout>()
  const later = (ms: number, run: () => void): void => void timers.add(setTimeout(run, ms))
  gsx.onRequested = (id) => {
    later(GSX_ARRIVES_MS, () => gsx.setState(id, 'performing'))
    later(GSX_ARRIVES_MS + GSX_WORKS_MS, () => gsx.setState(id, 'completed'))
  }
  session.closing.push(() => {
    for (const timer of timers) clearTimeout(timer)
    return server.stop()
  })
  return { server, gsx }
}

/** The sim PC: a hidden WingLog, parked until tracking starts, then flying the recorded flight. */
async function startHost(session: Session, fixture: string, atc: FakeBeyondAtcServer): Promise<LaunchedApp> {
  const profile = mkdtempSync(join(tmpdir(), 'winglog-sim-pc-profile-'))
  session.closing.push(() => rmSync(profile, { recursive: true, force: true }))
  const host = await launchApp({
    userDataDir: profile,
    env: {
      ...atc.env,
      WINGLOG_E2E_LAN_ADDRESS: LOOPBACK,
      WINGLOG_E2E_WINDOW: 'hidden',
      WINGLOG_E2E_FIXTURE: fixture,
      WINGLOG_E2E_REPLAY_HOLD: '1',
      WINGLOG_E2E_REPLAY_SPEED: String(session.speed)
    }
  })
  session.closing.push(host.cleanup)
  // Parked until the pilot presses Start tracking.
  await host.window.evaluate(() => window.winglog.settingsSetTracking({ autoStart: false, autoFinish: true }))
  await seedSimPc(host.window, profile, session.flight)
  return host
}

/** Opens the window to use, and pairs it with the sim PC. */
async function startClient(session: Session, host: LaunchedApp, port: number): Promise<Page> {
  const code = await host.window.evaluate(
    async () => (await window.winglog.lanStartPairing('twin')).twinPairing?.code ?? ''
  )
  const client = await launchApp({
    computerLanguage: true,
    env: { WINGLOG_E2E_LAN_ADDRESS: LOOPBACK, WINGLOG_E2E_WINDOW: 'normal' }
  })
  session.closing.push(client.cleanup)
  await client.window.evaluate(([address, pairing]) => window.winglog.hostLinkPair(address, pairing), [
    `${LOOPBACK}:${port}`,
    code
  ] as const)
  await client.window
    .getByText(/^Connected to the sim PC/)
    .waitFor({ state: 'attached', timeout: CONNECT_TIMEOUT_MS })
  return client.window
}

/** The keys of the menu, each one's action. */
function keyActions(
  host: LaunchedApp,
  atc: FakeBeyondAtcServer,
  port: number
): Record<string, () => Promise<string> | string> {
  let said = 0
  let plugged = true
  let shown = false
  return {
    a: () => {
      const lines = CONVERSATION[said++ % CONVERSATION.length]
      atc.sendLines(...lines)
      return lines[1]
    },
    d: async () => {
      plugged = !plugged
      await host.window.evaluate(
        ([on, lanPort]) =>
          window.winglog
            .lanSetSettings({ enabled: on, twinEnabled: on, port: lanPort })
            .then(() => undefined),
        [plugged, port] as const
      )
      return plugged ? 'The sim PC is back.' : 'The sim PC is unplugged. Press d to plug it back in.'
    },
    w: async () => {
      shown = !shown
      await host.app.evaluate(({ BrowserWindow }, show) => {
        const window = BrowserWindow.getAllWindows()[0]
        if (show) window?.show()
        else window?.hide()
      }, shown)
      return shown ? "The sim PC's window is open." : "The sim PC's window is hidden."
    },
    p: async () => {
      const code = await host.window.evaluate(
        async () => (await window.winglog.lanStartPairing()).pairing?.code ?? ''
      )
      return `http://${LOOPBACK}:${port}/#code=${code}`
    }
  }
}

/** Answers the keys until q, Ctrl+C or the window closing. */
async function runMenu(page: Page, actions: ReturnType<typeof keyActions>): Promise<void> {
  const input = process.stdin
  await new Promise<void>((stop) => {
    page.once('close', () => stop())
    process.once('SIGINT', () => stop())
    process.once('SIGTERM', () => stop())
    if (input.isTTY) input.setRawMode(true)
    input.resume()
    input.on('data', (data: Buffer) => {
      for (const key of data.toString().toLowerCase()) {
        if (key === 'q' || key === '\u0003') return stop()
        const action = actions[key]
        if (!action) continue
        Promise.resolve()
          .then(action)
          .then((line) => console.log(`  ${line}`))
          .catch((err: unknown) => console.error(`  That didn't work: ${String(err)}`))
      }
    })
  })
  if (input.isTTY) input.setRawMode(false)
  input.pause()
}

async function run(session: Session): Promise<void> {
  const recording = resolve('src/main/tracking/__fixtures__', session.flight.fixture)
  console.log('Building WingLog from this checkout…')
  await buildCopy(session)
  // The session now runs in the copy's folder, which goes when it ends.
  const fixture = resolve('flight.ndjson')
  trimRecording(recording, fixture)

  console.log('Starting the pretend sim PC…')
  const atc = await FakeBeyondAtcServer.start()
  session.closing.push(() => atc.stop())
  const { server, gsx } = await startGsx(session)
  const host = await startHost(session, fixture, atc)
  const port = await freePort()
  await host.window.evaluate(
    async ([lanPort, gsxPort, address]) => {
      const api = window.winglog
      await api.lanSetSettings({ enabled: true, twinEnabled: true, port: lanPort })
      await api.settingsSetGsxRemote({ enabled: true, host: address, port: gsxPort })
      await api.settingsSetBeyondAtc({ enabled: true, host: address })
    },
    [port, server.port, LOOPBACK] as const
  )
  await Promise.all([atc.waitForConnection(), server.waitForConnection()])
  gsx.sendBootSnapshot()
  atc.sendLines(...LARGE_REAL_SNAPSHOT, ...FREQUENCIES_RESPONSE)

  const page = await startClient(session, host, port)
  const { dep, arr } = session.flight
  console.log(`
Ready. The WingLog window is paired with a pretend sim PC.

  To fly: open Track and press Start tracking. RPA72 ${dep} → ${arr} plays at ${session.speed} times real speed.
  Ground services: ask for anything; each one takes about 25 seconds.
${HELP}`)
  await runMenu(page, keyActions(host, atc, port))
}

async function main(): Promise<void> {
  const session: Session = { ...readOptions(), closing: [] }
  try {
    await run(session)
  } finally {
    console.log('Closing…')
    for (const close of session.closing.reverse()) {
      await Promise.resolve()
        .then(close)
        .catch((err: unknown) => console.warn(String(err)))
    }
  }
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
  .finally(() => process.exit())
