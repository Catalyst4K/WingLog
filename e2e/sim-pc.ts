/**
 * `npm run sim:pc`: a pretend sim PC on this computer, and a WingLog window paired with it, to try the features that need the simulator,
 * GSX or BeyondATC without any of them. The PC is a second, hidden WingLog replaying a recorded flight, with stand-ins for GSX and
 * BeyondATC. Both use throwaway profiles and talk to each other only over this computer's own address, so nothing here reaches the real logbook
 * or the cloud. The map, airline logos, an aircraft's Look up and SimBrief still use the internet, as in the app. Choices: `npm run sim:pc -- --flight arrival --speed 20`,
 * and `--free` for a free flight, with no plan.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from '@playwright/test'
import { FakeBeyondAtcServer, FREQUENCIES_RESPONSE, LARGE_REAL_SNAPSHOT } from './beyondatc-server'
import { FakeGsxRemoteServer } from './gsx-remote-server'
import { ScriptedGsx } from './gsx-routine-session'
import { freePort } from './lan-device'
import { launchApp, type LaunchedApp } from './launch-app'
import { seedSimPc } from './sim-pc-seed'
import { planFromRecording, readOptions, trimRecording, type SimPcOptions } from '../scripts/sim-pc-recording'

const LOOPBACK = '127.0.0.1'
/** How long the pretend GSX takes to arrive at the aircraft, and then to do the work. */
const GSX_ARRIVES_MS = 4_000
const GSX_WORKS_MS = 20_000
const CONNECT_TIMEOUT_MS = 15_000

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

/** The checkout's folders the built copy borrows. */
const BORROWED = ['node_modules', 'drizzle', 'resources', 'build']

interface Session extends SimPcOptions {
  /** Undone last to first when the session ends. */
  closing: (() => Promise<unknown> | void)[]
}

const folders: string[] = []
let builder: ChildProcess | null = null

function temporaryFolder(name: string): string {
  const folder = mkdtempSync(join(tmpdir(), name))
  folders.push(folder)
  return folder
}

/** Runs as the process ends, however it ends: Playwright ends it by itself on Ctrl+C. */
function removeFolders(): void {
  builder?.kill()
  process.chdir(tmpdir())
  for (const folder of folders.splice(0)) {
    // The links first, so nothing can follow one into the checkout.
    for (const name of BORROWED) {
      try {
        unlinkSync(join(folder, name))
      } catch {
        // A profile has none.
      }
    }
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
    } catch (err) {
      console.warn(`Couldn't remove ${folder}: ${String(err)}`)
    }
  }
}

/** Runs one of the project's own build tools, showing its output only if it fails. */
function build(script: string, args: string[], env: Record<string, string> = {}): Promise<void> {
  return new Promise((done, failed) => {
    const child = spawn(process.execPath, [join('node_modules', script), ...args], {
      env: { ...process.env, ...env }
    })
    builder = child
    let output = ''
    child.stdout.on('data', (data: Buffer) => (output += data.toString()))
    child.stderr.on('data', (data: Buffer) => (output += data.toString()))
    child.once('error', failed)
    child.once('exit', (code) => {
      builder = null
      if (code === 0) done()
      else failed(new Error(`${script} failed\n${output}`))
    })
  })
}

/** Builds the app into a folder of its own, so a session left open doesn't mind the checkout being rebuilt under it. */
async function buildCopy(): Promise<void> {
  const copy = temporaryFolder('winglog-sim-pc-')
  copyFileSync('package.json', join(copy, 'package.json'))
  for (const folder of BORROWED) {
    symlinkSync(resolve(folder), join(copy, folder), 'junction')
  }
  const out = join(copy, 'out')
  mkdirSync(out)
  const flags = {
    WINGLOG_MULTI_DEVICE: '1',
    WINGLOG_CLOUD_SYNC: '0',
    WINGLOG_DEV_BUILD: '0'
  }
  await build('electron-vite/bin/electron-vite.js', ['build', '--outDir', out], flags)
  await build('vite/bin/vite.js', [
    'build',
    '--config',
    'config/vite.lan.config.ts',
    '--outDir',
    join(out, 'lan')
  ])
  process.chdir(copy)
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
async function startHost(
  session: Session,
  recording: string,
  atc: FakeBeyondAtcServer
): Promise<LaunchedApp> {
  const profile = temporaryFolder('winglog-sim-pc-profile-')
  const fixture = resolve('flight.ndjson')
  writeFileSync(fixture, recording)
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
  const plan = session.free ? null : planFromRecording(recording, session.flight, session.speed)
  await seedSimPc(host.window, profile, session.flight, plan)
  return host
}

/** Opens the window to use, and pairs it with the sim PC. */
async function startClient(session: Session, host: LaunchedApp, port: number): Promise<Page> {
  const code = await host.window.evaluate(
    async () => (await window.winglog.lanStartPairing('twin')).twinPairing?.code ?? ''
  )
  const profile = temporaryFolder('winglog-sim-pc-window-')
  const env = { WINGLOG_E2E_LAN_ADDRESS: LOOPBACK }
  if (process.platform === 'win32') {
    // A Windows PC starts as a sim PC itself, and which one it is is read only as it starts.
    const setup = await launchApp({ userDataDir: profile, env: { ...env, WINGLOG_E2E_WINDOW: 'hidden' } })
    await setup.window.evaluate(() => window.winglog.settingsSetRunMode('client'))
    await setup.cleanup()
  }
  const client = await launchApp({
    userDataDir: profile,
    // The launch finds the first-run dialog by its English name.
    computerLanguage: Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en'),
    // Not asking to be the sim PC, so a Mac starts as the second computer it is (src/main/e2e-sim-pc.ts).
    env: { ...env, WINGLOG_E2E_WINDOW: 'normal', WINGLOG_E2E_SIM_PC: '' }
  })
  session.closing.push(client.cleanup)
  await client.window.evaluate(([address, pairing]) => window.winglog.hostLinkPair(address, pairing), [
    `${LOOPBACK}:${port}`,
    code
  ] as const)
  await client.window.waitForFunction(
    async () => (await window.winglog.hostLinkGetStatus()).state === 'connected',
    undefined,
    { timeout: CONNECT_TIMEOUT_MS }
  )
  // On a Mac closing the window only hides it; here it ends the session.
  await client.app.evaluate(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.once('close', () => app.quit())
  })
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
      const shown = await host.app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]
        if (!window) return false
        if (window.isVisible()) window.hide()
        else window.show()
        return window.isVisible()
      })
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

/** Answers the keys until q, Ctrl+C or either WingLog closing. */
async function runMenu(host: LaunchedApp, page: Page, actions: ReturnType<typeof keyActions>): Promise<void> {
  const input = process.stdin
  await new Promise<void>((stop) => {
    page.once('close', () => stop())
    host.app.once('close', () => stop())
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
  const recording = trimRecording(
    readFileSync(join('src/main/tracking/__fixtures__', session.flight.fixture), 'utf8')
  )
  console.log('Building WingLog from this checkout…')
  await buildCopy()

  console.log('Starting the pretend sim PC…')
  const atc = await FakeBeyondAtcServer.start()
  session.closing.push(() => atc.stop())
  const { server, gsx } = await startGsx(session)
  const host = await startHost(session, recording, atc)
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
  await Promise.race([
    Promise.all([atc.waitForConnection(), server.waitForConnection()]),
    delay(CONNECT_TIMEOUT_MS).then(() => {
      throw new Error("The pretend sim PC didn't reach the pretend GSX and BeyondATC.")
    })
  ])
  gsx.sendBootSnapshot()
  atc.sendLines(...LARGE_REAL_SNAPSHOT, ...FREQUENCIES_RESPONSE)

  const page = await startClient(session, host, port)
  const { dep, arr } = session.flight
  console.log(`
Ready. The WingLog window is paired with a pretend sim PC.

  To fly: open Track and press Start tracking. RPA72 ${dep} → ${arr} plays at ${session.speed} times real speed.
  Ground services: ask for anything; each one takes about 25 seconds.
${HELP}`)
  await runMenu(host, page, keyActions(host, atc, port))
}

async function closeSession(session: Session): Promise<void> {
  for (const close of session.closing.splice(0).reverse()) {
    await Promise.resolve()
      .then(close)
      .catch((err: unknown) => console.warn(String(err)))
  }
}

async function main(): Promise<void> {
  const session: Session = { ...readOptions(process.argv.slice(2)), closing: [] }
  let stopping = false
  const stop = (): void => {
    if (stopping) return
    stopping = true
    console.log('Closing…')
    void closeSession(session).finally(() => process.exit(130))
  }
  process.on('exit', removeFolders)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop)
  try {
    await run(session)
    if (!stopping) console.log('Closing…')
  } catch (err) {
    // Stopping while it starts makes whatever was starting fail.
    if (!stopping) throw err
  } finally {
    if (!stopping) await closeSession(session)
  }
  // The signal's own closing ends the process.
  if (stopping) await new Promise(() => {})
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
  .finally(() => process.exit())
