/**
 * The live connection to GSX Pro's Remote Client server: GSX's services, menu, prompt, gate and
 * command bar, from its snapshot and patch messages, and the commands the Ground services tab sends.
 */
import { EventEmitter } from 'node:events'
import { NodeServiceSocket, type ServiceSocket, type ServiceSocketCtor } from '../net/service-socket'
import type {
  GsxRemoteCommand,
  GsxRemoteCommandBar,
  GsxRemoteCommandId,
  GsxRemoteConnectionStatus,
  GsxRemoteGateInfo,
  GsxRemoteMenuState,
  GsxRemotePromptState,
  GsxRemoteServiceStatus
} from '@shared/ipc'

/** GSX's own four static command-bar buttons, read verbatim from `menu.js`'s `STATIC_COMMANDS` array (id/label; the wire
 *  only carries icon images keyed by these ids, never labels). `SETTINGS` is deliberately excluded: see
 *  `GsxRemoteCommand`'s doc comment in `src/shared/ipc.ts`. */
const STATIC_COMMANDS: { id: GsxRemoteCommand['id']; label: string; confirm: boolean }[] = [
  { id: 'CUSTOMIZE_AIRPORT_POSITION', label: 'Customize Airport', confirm: false },
  { id: 'CUSTOMIZE_AIRPLANE', label: 'Customize Aircraft', confirm: false },
  { id: 'RESTART_COUATL', label: 'Restart Couatl', confirm: true }
]

/** The `ws` npm package's WebSocket, not the global/`node:http` one: BeyondAtcService found Node's built-in WebSocket
 *  silently dropping every line after the first in a large multi-line burst (it mishandles fragmentation that `ws`
 *  reassembles), and GSX's `commandIcons`/`commandIconsSvg` snapshots (base64 data URIs, potentially several KB) are a
 *  plausible trigger for the same bug. Injected so tests don't need a real GSX install (like SimConnectService's
 *  OpenSimConnect). */
export type WebSocketCtor = ServiceSocketCtor

export const EMPTY_MENU: GsxRemoteMenuState = {
  menuShown: false,
  searchActive: false,
  searchSession: 0,
  title: '',
  header: '',
  subtitle: '',
  entries: [],
  icons: [],
  disabled: [],
  layout: ''
}

// GSX's own client uses this exact backoff (connection.js, docs/gsx-notes.md) — matched
// here rather than invented, since it's already tuned for GSX's own reconnect behaviour
// (fast after an engine restart, backing off if it stays down).
const RECONNECT_MIN_MS = 250
const RECONNECT_MAX_MS = 600
const RECONNECT_BACKOFF_FACTOR = 1.6

const MAX_SEARCH_LENGTH = 64
// GSX's prompts ask for things like a fuel amount or a gate name; far above any real answer.
const MAX_PROMPT_LENGTH = 256

export const EMPTY_COMMAND_BAR: GsxRemoteCommandBar = { commands: [], simbrief: null, simbriefIconUri: null }

interface GsxRemoteServiceEvents {
  status: [GsxRemoteConnectionStatus]
  services: [GsxRemoteServiceStatus[]]
  gate: [GsxRemoteGateInfo | null]
  menu: [GsxRemoteMenuState]
  prompt: [GsxRemotePromptState | null]
  commandBar: [GsxRemoteCommandBar]
  /** Every message received and every command sent, unparsed: the dev build's capture and
   *  diagnostic log (winglog-backend robustness/dev-build.md). */
  raw: [{ direction: 'in' | 'out'; text: string }]
}

/** GSX's own wire message (docs/gsx-notes.md). A snapshot flattens the whole state onto the message itself; a patch
 *  replaces one top-level key (null drops it), never deep-merged, matching GSX's own store.js. */
interface SnapshotMessage {
  type: 'snapshot'
  [key: string]: unknown
}
interface PatchMessage {
  type: 'patch'
  path: string
  value: unknown
}
type GsxMessage = SnapshotMessage | PatchMessage | { type: string }

function isServiceArray(value: unknown): value is GsxRemoteServiceStatus[] {
  return Array.isArray(value)
}

/** The raw wire `/menu` object — everything but `menuShown`, which is GSX's own *separate*
 *  top-level key (`/menuShown`), not part of the menu object itself (same for `/search`).
 *
 * @param value A wire value.
 * @returns Whether it's a menu.
 */
function isRawMenu(
  value: unknown
): value is Omit<GsxRemoteMenuState, 'menuShown' | 'searchActive' | 'searchSession'> {
  return typeof value === 'object' && value !== null && 'entries' in value
}

function isPromptState(value: unknown): value is GsxRemotePromptState {
  return typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'text'
}

/** The raw wire `/airport` object, `{icao, name, country}` (docs/gsx-notes.md, round 6). Only `icao`/`name` are used;
 *  `country` isn't shown anywhere.
 *
 * @param value A wire value.
 * @returns Whether it's an airport.
 */
function isRawAirport(value: unknown): value is { icao: string; name: string } {
  return typeof value === 'object' && value !== null && typeof (value as { icao?: unknown }).icao === 'string'
}

/** The raw wire `/commandIcons` or `/commandIconsSvg` object, `{COMMAND_ID: dataUri}`.
 *
 * @param value A wire value.
 * @returns Whether it's an icon map.
 */
function isIconMap(value: unknown): value is Record<string, string> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * An icon is drawn by every screen showing GSX, so only the picture itself is passed on, never an address to fetch.
 *
 * @param value What GSX sent for a command.
 * @returns The picture as a data address, or null.
 */
function iconData(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('data:image/') ? value : null
}

function isRawSimBrief(value: unknown): value is { status: string; error: string; gen: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { status?: unknown }).status === 'string' &&
    typeof (value as { gen?: unknown }).gen === 'number'
  )
}

/**
 * Owns the live WebSocket connection to GSX Pro's own "Remote Client" server (winglog-backend's
 * docs/plans/gsx-remote-control.md; protocol findings in docs/gsx-notes.md). Tracks GSX's state as a flat object, like
 * GSX's own store.js, and exposes the three slices WingLog's UI needs: services (read-only status), menu (the control
 * surface, generic and index-based) and prompt (a free-text modal). No embed and no exception to the
 * renderer-never-touches-network rule.
 */
export class GsxRemoteService extends EventEmitter<GsxRemoteServiceEvents> {
  private ws: ServiceSocket | undefined
  private stopped = true
  private reconnectTimer: NodeJS.Timeout | undefined
  private backoffMs = RECONNECT_MIN_MS
  private status: GsxRemoteConnectionStatus = { state: 'disconnected', lastError: null }

  private state: Record<string, unknown> = {}

  constructor(
    private host: string,
    private port: number,
    private readonly WebSocketImpl: WebSocketCtor = NodeServiceSocket
  ) {
    super()
  }

  getStatus(): GsxRemoteConnectionStatus {
    return this.status
  }

  getServices(): GsxRemoteServiceStatus[] {
    const value = this.state.services
    return isServiceArray(value) ? value : []
  }

  getMenu(): GsxRemoteMenuState {
    const raw = this.state.menu
    const base = isRawMenu(raw) ? raw : EMPTY_MENU
    // `menuShown` is a separate top-level key from `menu` (docs/gsx-notes.md); GSX's own client gates on both, so this
    // combines them into one value for callers.
    const search = this.state.search as { active?: unknown; session?: unknown } | undefined
    return {
      ...base,
      menuShown: this.state.menuShown === true,
      searchActive: typeof search === 'object' && search !== null && search.active === true,
      searchSession:
        typeof search === 'object' && search !== null && typeof search.session === 'number'
          ? search.session
          : 0
    }
  }

  getPrompt(): GsxRemotePromptState | null {
    const value = this.state.prompt
    return isPromptState(value) ? value : null
  }

  /** `state.airport`/`state.parking`/`state.gateProperties`: three wire keys combined into one value for callers, like
   *  getMenu's menuShown. `airport` and `parking` are absent (not empty) until GSX has resolved a gate
   *  (docs/gsx-notes.md, round 6).
   *
   * @returns The gate, or null before GSX has one.
   */
  getGateInfo(): GsxRemoteGateInfo | null {
    const airport = this.state.airport
    const parking = this.state.parking
    if (!isRawAirport(airport) || typeof parking !== 'string') return null
    const gateProperties = this.state.gateProperties
    return {
      airportIcao: airport.icao,
      airportName: airport.name,
      parking,
      gateProperties: Array.isArray(gateProperties) ? gateProperties.filter((p) => typeof p === 'string') : []
    }
  }

  /** `state.commandIcons`/`commandIconsSvg`/`simbrief` combined into the three remotely-triggerable command-bar buttons
   *  plus SimBrief's reload state (docs/gsx-notes.md). SVG icons are preferred over PNG, like `menu.js`'s own fallback
   *  order. A command with no icon in either map yet still appears, with `iconUri: null`: `STATIC_COMMANDS`' ids and labels
   *  are static.
   *
   * @returns The bar's commands and the SimBrief button.
   */
  getCommandBar(): GsxRemoteCommandBar {
    const svgIcons = this.state.commandIconsSvg
    const pngIcons = this.state.commandIcons
    const svg = isIconMap(svgIcons) ? svgIcons : {}
    const png = isIconMap(pngIcons) ? pngIcons : {}
    const commands: GsxRemoteCommand[] = STATIC_COMMANDS.map((c) => ({
      id: c.id,
      label: c.label,
      iconUri: iconData(svg[c.id] ?? png[c.id]),
      confirm: c.confirm
    }))
    const simbrief = this.state.simbrief
    return {
      commands,
      simbrief: isRawSimBrief(simbrief) ? simbrief : null,
      simbriefIconUri: iconData(svg.RELOAD_SIMBRIEF ?? png.RELOAD_SIMBRIEF)
    }
  }

  /** Runs one of the three command-bar commands — GSX's own client's exact wire shape
   *  (`menu.js`: `cmd("command.run", { command: c.id })`). The confirm-before-restart
   *  behaviour is a UI concern (GsxRemotePanel), not enforced here, same as GSX's own
   *  client keeps it in menu.js rather than in its own transport layer. */
  /**
   * Only the ids GSX's command bar actually has — the value crosses from the renderer.
   *
   * @param id The command, from the renderer.
   */
  runCommand(id: unknown): void {
    if (id !== 'RELOAD_SIMBRIEF' && !STATIC_COMMANDS.some((c) => c.id === id)) return
    this.sendCommand('command.run', { command: id as GsxRemoteCommandId })
  }

  start(): void {
    this.stopped = false
    this.connect()
  }

  stop(): void {
    this.stopped = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.ws?.close()
    this.ws = undefined
    this.forgetQuestion()
  }

  /**
   * Restarts against a possibly-changed host/port — settings changed while connected.
   *
   * @param host GSX's host.
   * @param port Its Remote Client port.
   */
  reconfigure(host: string, port: number): void {
    this.host = host
    this.port = port
    if (!this.stopped) {
      this.ws?.close()
      this.connect()
    }
    this.forgetQuestion()
    this.state = {}
  }

  /** Picks the menu entry at this index — the only interaction GSX's own menu model
   *  exposes (docs/gsx-notes.md). No-op if not connected. */
  /**
   * An entry of the menu GSX is showing right now, by position.
   *
   * @param index The entry's position, from the renderer.
   */
  pickMenu(index: unknown): void {
    if (
      !Number.isInteger(index) ||
      (index as number) < 0 ||
      (index as number) >= this.getMenu().entries.length
    )
      return
    this.sendCommand('menu.pick', { index })
  }

  /** The gate-search box's whole current text: GSX's own client sends `menu.search` with `{text}` on every keystroke
   *  (docs/gsx-notes.md). Validated here since it crosses from the renderer: a non-string is dropped, and the text is
   *  capped well above any real gate name.
   *
   * @param text The search text, from the renderer.
   */
  search(text: unknown): void {
    if (typeof text !== 'string') return
    this.sendCommand('menu.search', { text: text.slice(0, MAX_SEARCH_LENGTH) })
  }

  /** Opens the menu tree if closed, closes it if open: the same single toggle GSX's own client's header sends
   *  (`menu.toggle`/`menu.close`). It is the only way a remote opens the menu without the in-sim panel opening, and
   *  passively mirroring `state.menu` is not enough (docs/gsx-notes.md). */
  toggleMenu(): void {
    if (this.getMenu().menuShown) this.sendCommand('menu.close')
    else this.sendCommand('menu.toggle')
  }

  /** Opens the menu only if it is closed. A routine uses this instead of `toggleMenu`, which would close a menu that opened
   *  a moment ago.
   *
   * @returns Whether a toggle was sent.
   */
  openMenuIfClosed(): boolean {
    if (this.getMenu().menuShown) return false
    this.sendCommand('menu.toggle')
    return true
  }

  /** Closes the menu only if it is open.
   *
   * @returns Whether a close was sent.
   */
  closeMenuIfOpen(): boolean {
    if (!this.getMenu().menuShown) return false
    this.sendCommand('menu.close')
    return true
  }

  /** Picks an entry only if the menu is still the one the caller read: `menu.pick` is an index into whatever menu is open, and a
   *  menu GSX opens by itself (the refuelling level, an operator choice) can replace the one a pick was meant for
   *  (docs/gsx-notes.md, routines). Compares the title and the entry's label as they are right now.
   *
   * @param index The entry's position.
   * @param title The menu's title when the pick was decided.
   * @param label The entry's label when the pick was decided.
   * @returns Whether the pick was sent.
   */
  pickMenuChecked(index: number, title: string, label: string): boolean {
    const menu = this.getMenu()
    if (!menu.menuShown || menu.title !== title || menu.entries[index] !== label) return false
    this.pickMenu(index)
    return true
  }

  submitPrompt(gen: unknown, text: unknown): void {
    if (!Number.isInteger(gen) || typeof text !== 'string') return
    this.sendCommand('input.submit', { gen, text: text.slice(0, MAX_PROMPT_LENGTH) })
  }

  cancelPrompt(gen: unknown): void {
    if (!Number.isInteger(gen)) return
    this.sendCommand('input.cancel', { gen })
  }

  private sendCommand(verb: string, args?: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== this.ws.OPEN) return
    const text = JSON.stringify(args ? { type: 'command', verb, args } : { type: 'command', verb })
    this.ws.send(text)
    this.emit('raw', { direction: 'out', text })
  }

  private setStatus(status: GsxRemoteConnectionStatus): void {
    this.status = status
    this.emit('status', status)
  }

  /**
   * Opens the WebSocket to the GSX remote service and wires its events. A failed or dropped connection
   * schedules a reconnect.
   */
  private connect(): void {
    if (this.stopped) return
    this.setStatus({ state: 'connecting', lastError: null })

    let socket: ServiceSocket
    try {
      socket = new this.WebSocketImpl(`ws://${this.host}:${this.port}/`)
    } catch (err) {
      this.scheduleReconnect((err as Error).message)
      return
    }
    this.ws = socket

    socket.addEventListener('open', () => {
      this.backoffMs = RECONNECT_MIN_MS
      this.setStatus({ state: 'connected', lastError: null })
      socket.send(JSON.stringify({ type: 'subscribe', channels: ['state', 'prompts', 'toasts'] }))
    })

    socket.addEventListener('message', (event: { data: unknown }) => {
      if (this.ws !== socket) return // still arriving while a socket we closed finishes closing
      const raw = typeof event.data === 'string' ? event.data : String(event.data)
      this.emit('raw', { direction: 'in', text: raw })
      let message: GsxMessage
      try {
        message = JSON.parse(raw)
      } catch {
        return
      }
      this.handleMessage(message)
    })

    socket.addEventListener('close', () => {
      if (this.ws !== socket) return // a stale socket's late close, already superseded
      this.ws = undefined
      this.scheduleReconnect()
      this.forgetQuestion()
    })

    socket.addEventListener('error', () => {
      try {
        socket.close()
      } catch {
        // onclose drives the actual reconnect
      }
    })
  }

  /**
   * Applies one message from GSX: a snapshot replaces the whole state, anything else updates part of
   * it. Emits the services, gate and menu events for what changed.
   *
   * @param message The parsed message.
   */
  private handleMessage(message: GsxMessage): void {
    if (message.type === 'snapshot') {
      const snapshot: Record<string, unknown> = { ...(message as SnapshotMessage) }
      delete snapshot.type
      this.state = snapshot
      this.emit('services', this.getServices())
      this.emit('gate', this.getGateInfo())
      this.emit('menu', this.getMenu())
      this.emit('prompt', this.getPrompt())
      this.emit('commandBar', this.getCommandBar())
      return
    }
    if (message.type === 'patch') {
      const { path, value } = message as PatchMessage
      const key = path.replace(/^\//, '')
      if (value === null) delete this.state[key]
      else this.state[key] = value

      if (key === 'services') this.emit('services', this.getServices())
      else if (key === 'airport' || key === 'parking' || key === 'gateProperties') {
        this.emit('gate', this.getGateInfo())
      } else if (key === 'menu' || key === 'menuShown' || key === 'search') this.emit('menu', this.getMenu())
      else if (key === 'prompt') this.emit('prompt', this.getPrompt())
      else if (key === 'commandIcons' || key === 'commandIconsSvg' || key === 'simbrief') {
        this.emit('commandBar', this.getCommandBar())
      }
    }
  }

  /**
   * Drops the menu and the text prompt GSX was showing, and tells every screen: with no connection nothing can answer them. GSX sends its
   * whole state when it is back, so one it is still asking returns. Called after the status changes, so a routine hears of the lost
   * connection before it sees the menu close.
   */
  private forgetQuestion(): void {
    const keys = ['menu', 'menuShown', 'search', 'prompt'].filter((key) => key in this.state)
    // Each failed attempt to reconnect comes here too, with nothing left to forget.
    if (keys.length === 0) return
    for (const key of keys) delete this.state[key]
    this.emit('menu', this.getMenu())
    this.emit('prompt', this.getPrompt())
  }

  private scheduleReconnect(lastError: string | null = null): void {
    if (this.stopped) return
    this.setStatus({ state: 'disconnected', lastError })
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => this.connect(), this.backoffMs)
    this.backoffMs = Math.min(RECONNECT_MAX_MS, Math.round(this.backoffMs * RECONNECT_BACKOFF_FACTOR))
  }
}
