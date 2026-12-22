/** The airline logo: the file the pilot picks is checked, squared and capped in the main process before it can be saved. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IpcChannels, type Airline } from '@shared/ipc'
import { createDb, type WingLogDb } from '../db/client'
import { fakeIpc } from './fake-ipc'
import { registerAirlineHandlers } from './airline-handlers'

const chosen = vi.hoisted(() => ({ path: '', pngBytes: 1000, empty: false }))
const decode = vi.hoisted(() => vi.fn())

vi.mock('electron', () => {
  const picture = {
    isEmpty: () => chosen.empty,
    getSize: () => ({ width: 300, height: 200 }),
    resize: vi.fn(() => picture),
    toBitmap: () => Buffer.alloc(128 * 128 * 4),
    toPNG: () => Buffer.alloc(chosen.pngBytes, 1)
  }
  return {
    dialog: { showOpenDialog: async () => ({ canceled: chosen.path === '', filePaths: [chosen.path] }) },
    nativeImage: {
      createFromBuffer: (bytes: Buffer) => {
        decode(bytes)
        return picture
      },
      createFromBitmap: () => picture
    }
  }
})

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32)])
const JPEG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(32)])
const GIF = Buffer.from('GIF89a' + '\0'.repeat(32), 'latin1')
const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ' + '\0'.repeat(32), 'latin1')
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')

let folder: string
let db: WingLogDb
let invoke: ReturnType<typeof fakeIpc>['invoke']

/** Puts the bytes in a file the fake dialog will pick. */
function pick(name: string, bytes: Buffer): void {
  chosen.path = join(folder, name)
  writeFileSync(chosen.path, bytes)
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'winglog-airline-logo-'))
  Object.assign(chosen, { path: '', pngBytes: 1000, empty: false })
  decode.mockClear()
  db = createDb(':memory:').db
  migrate(db, { migrationsFolder: 'drizzle' })
  const ipc = fakeIpc()
  registerAirlineHandlers(ipc.ipcMain, {
    db,
    window: {} as BrowserWindow,
    scheduleBackgroundSync: vi.fn(),
    openExternal: vi.fn()
  })
  invoke = ipc.invoke
})

afterEach(() => rmSync(folder, { recursive: true, force: true }))

it('accepts a PNG or a JPEG and returns it as a PNG data URL', async () => {
  pick('logo.png', PNG)
  expect(await invoke(IpcChannels.fleetAirlineLogo)).toMatch(/^data:image\/png;base64,/)
  pick('logo.jpg', JPEG)
  expect(await invoke(IpcChannels.fleetAirlineLogo)).toMatch(/^data:image\/png;base64,/)
})

it.each([
  ['a GIF', 'logo.gif', GIF],
  ['a WebP', 'logo.webp', WEBP],
  ['an SVG renamed to .png', 'logo.png', SVG]
])('refuses %s before decoding it', async (_, name, bytes) => {
  pick(name, bytes)
  await expect(invoke(IpcChannels.fleetAirlineLogo)).rejects.toThrow()
  expect(decode).not.toHaveBeenCalled()
})

it('refuses a picture that does not decode, or is still over the cap once shrunk', async () => {
  pick('logo.png', PNG)
  chosen.empty = true
  await expect(invoke(IpcChannels.fleetAirlineLogo)).rejects.toThrow()
  chosen.empty = false
  chosen.pngBytes = 80_001
  await expect(invoke(IpcChannels.fleetAirlineLogo)).rejects.toThrow()
})

it('returns nothing when the pilot cancels', async () => {
  expect(await invoke(IpcChannels.fleetAirlineLogo)).toBeNull()
})

it('saves only the logo prepared here, or the one already saved', async () => {
  const forged = 'data:image/png;base64,' + Buffer.from('<script>').toString('base64')
  expect(() => invoke(IpcChannels.fleetAirlineSave, { name: 'Crosswind', logo: forged })).toThrow(
    'Invalid airline'
  )

  pick('logo.png', PNG)
  const logo = (await invoke(IpcChannels.fleetAirlineLogo)) as string
  const saved = invoke(IpcChannels.fleetAirlineSave, { name: 'Crosswind', logo }) as Airline
  expect(saved.logo).toBe(logo)
  // Saving again with the stored logo is fine; the prepared one was used up.
  expect(
    (invoke(IpcChannels.fleetAirlineSave, { name: 'Crosswind Air', logo }, saved.id) as Airline).name
  ).toBe('Crosswind Air')
  expect(() => invoke(IpcChannels.fleetAirlineSave, { name: 'Other', logo })).toThrow('Invalid airline')
})
