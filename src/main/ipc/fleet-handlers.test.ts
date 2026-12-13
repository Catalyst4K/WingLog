import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { BrowserWindow } from 'electron'
import { IpcChannels, type Aircraft } from '@shared/ipc'
import { createDb, type WingLogDb } from '../db/client'
import { completeFlight, createFlight, startFlight } from '../db/flight-repo'
import { registerFleetHandlers } from './fleet-handlers'
import { fakeIpc } from './fake-ipc'

const importAircraft = vi.fn()
const exportAircraft = vi.fn()
vi.mock('../db/aircraft-import-export', () => ({
  importAircraft: (...args: unknown[]) => importAircraft(...args),
  exportAircraft: (...args: unknown[]) => exportAircraft(...args)
}))

const pickAircraftPhoto = vi.fn()
vi.mock('../aircraft-lookup/aircraft-photo-file', () => ({
  pickAircraftPhoto: (...args: unknown[]) => pickAircraftPhoto(...args)
}))

describe('fleet IPC handlers', () => {
  let db: WingLogDb
  let invoke: ReturnType<typeof fakeIpc>['invoke']
  const sync = vi.fn()
  const window = {} as BrowserWindow
  const openExternal = vi.fn().mockResolvedValue(undefined)

  beforeEach(() => {
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
    sync.mockClear()
    importAircraft.mockReset()
    exportAircraft.mockReset()
    pickAircraftPhoto.mockReset()
    openExternal.mockClear()
    const ipc = fakeIpc()
    invoke = ipc.invoke
    registerFleetHandlers(ipc.ipcMain, { db, window, scheduleBackgroundSync: sync, openExternal })
  })

  it('creates, updates and lists aircraft, syncing after each change', () => {
    const created = invoke(IpcChannels.aircraftCreate, {
      registration: ' G-EUPT ',
      icaoType: 'A319'
    }) as Aircraft
    expect(created.registration).toBe('G-EUPT')
    const updated = invoke(IpcChannels.aircraftUpdate, {
      id: created.id,
      registration: 'G-EUPT',
      icaoType: 'A320'
    }) as Aircraft
    expect(updated.icaoType).toBe('A320')
    expect((invoke(IpcChannels.aircraftList) as Aircraft[]).map((a) => a.icaoType)).toEqual(['A320'])
    expect(sync).toHaveBeenCalledTimes(2)
  })

  it('changes only the fields an edit carries', () => {
    const created = invoke(IpcChannels.aircraftCreate, {
      registration: 'G-EUPT',
      icaoType: 'A319'
    }) as Aircraft

    const updated = invoke(IpcChannels.aircraftUpdate, { id: created.id, operator: 'Test Air' }) as Aircraft

    expect(updated).toMatchObject({ registration: 'G-EUPT', icaoType: 'A319', operator: 'Test Air' })
  })

  it('rejects invalid input from the renderer', () => {
    expect(() => invoke(IpcChannels.aircraftCreate, { registration: '  ', icaoType: 'A320' })).toThrow(
      '"registration" is required'
    )
    expect(() =>
      invoke(IpcChannels.aircraftUpdate, { id: 999, registration: 'G-EUPT', icaoType: 'A320' })
    ).toThrow('Aircraft 999 not found')
    expect(() => invoke(IpcChannels.aircraftRetire, '1')).toThrow()
    expect(() => invoke(IpcChannels.aircraftUnretire, 1.5)).toThrow()
    expect(sync).not.toHaveBeenCalled()
  })

  it('retires, replaces, unretires and deletes', () => {
    const old = invoke(IpcChannels.aircraftCreate, { registration: 'G-EUPA', icaoType: 'A319' }) as Aircraft
    const replacement = invoke(IpcChannels.aircraftCreate, {
      registration: 'G-EUPB',
      icaoType: 'A319'
    }) as Aircraft
    invoke(IpcChannels.aircraftRetire, old.id)
    invoke(IpcChannels.aircraftUnretire, old.id)
    invoke(IpcChannels.aircraftReplace, old.id, replacement.id)
    invoke(IpcChannels.aircraftDelete, replacement.id)
    expect(sync).toHaveBeenCalledTimes(6)
  })

  it('imports (syncing only when something came in) and exports in the format asked for', async () => {
    importAircraft.mockResolvedValueOnce(null).mockResolvedValueOnce({ added: 2 })
    expect(await invoke(IpcChannels.aircraftImport, 'csv')).toBeNull()
    expect(sync).not.toHaveBeenCalled()
    expect(await invoke(IpcChannels.aircraftImport, 'anything')).toEqual({ added: 2 })
    expect(importAircraft).toHaveBeenLastCalledWith(db, window, 'json')
    expect(sync).toHaveBeenCalledTimes(1)
    invoke(IpcChannels.aircraftExport, 'csv')
    expect(exportAircraft).toHaveBeenCalledWith(db, window, 'csv')
  })

  it('opens the photo dialog over the window and answers with what it returns, saving nothing', async () => {
    pickAircraftPhoto
      .mockResolvedValueOnce({ dataUrl: 'data:image/jpeg;base64,AAAA' })
      .mockResolvedValueOnce(null)
    expect(await invoke(IpcChannels.aircraftPickPhoto)).toEqual({ dataUrl: 'data:image/jpeg;base64,AAAA' })
    expect(pickAircraftPhoto).toHaveBeenCalledWith(window)
    expect(await invoke(IpcChannels.aircraftPickPhoto)).toBeNull()
    expect(sync).not.toHaveBeenCalled()
    expect(invoke(IpcChannels.aircraftList)).toEqual([])
  })

  it('opens a Planespotters photo page in the browser', async () => {
    const page = 'https://www.planespotters.net/photo/1947470/g-eztk?utm_source=api'
    await invoke(IpcChannels.aircraftOpenPhotoPage, page)
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(page)
  })

  it.each([
    ['another site', 'https://evil.example/photo/1'],
    ['a look-alike host', 'https://www.planespotters.net.evil.example/photo/1'],
    ['a file', 'file:///C:/Windows/System32/calc.exe'],
    ['a script', 'javascript:alert(1)'],
    ['http', 'http://www.planespotters.net/photo/1'],
    ['something that is not text', 42]
  ])('does not open %s, which the renderer could send', async (_label, url) => {
    await invoke(IpcChannels.aircraftOpenPhotoPage, url)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('refuses a photo that is not a picture we made, from the renderer', () => {
    expect(() =>
      invoke(IpcChannels.aircraftCreate, {
        registration: 'G-EVIL',
        icaoType: 'A320',
        customPhoto: 'https://example.com/tracker.gif'
      })
    ).toThrow('"customPhoto" is not a picture or link WingLog can keep')
    expect(sync).not.toHaveBeenCalled()
  })

  it("lists an aircraft's flights, landings and last stands", () => {
    const aircraft = invoke(IpcChannels.aircraftCreate, {
      registration: 'B-HSL',
      icaoType: 'A320'
    }) as Aircraft
    const flight = createFlight(db, { aircraftId: aircraft.id, depIcao: 'VHHH', arrIcao: 'ZJSY' })
    startFlight(db, flight.id, 6000)
    completeFlight(db, flight.id, 3000)
    expect((invoke(IpcChannels.fleetListFlights, aircraft.id) as { id: number }[]).map((f) => f.id)).toEqual([
      flight.id
    ])
    expect(invoke(IpcChannels.fleetListLandings, aircraft.id)).toEqual([])
    expect(invoke(IpcChannels.fleetListLastParked)).toEqual([])
  })
})
