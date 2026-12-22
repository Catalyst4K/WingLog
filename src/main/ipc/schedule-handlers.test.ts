import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IpcChannels } from '@shared/ipc'
import { createAircraft } from '../db/aircraft-repo'
import { createDb, type WingLogDb } from '../db/client'
import { createScheduledFlight, listScheduledFlights } from '../db/scheduled-flight-repo'
import { scheduledFlight } from '../db/schema'
import { fakeIpc } from './fake-ipc'
import { registerScheduleHandlers } from './schedule-handlers'

describe('schedule IPC handlers', () => {
  let db: WingLogDb
  let id: number
  let invoke: ReturnType<typeof fakeIpc>['invoke']

  beforeEach(() => {
    db = createDb(':memory:').db
    migrate(db, { migrationsFolder: 'drizzle' })
    const aircraftId = createAircraft(db, { registration: 'G-SCHD', icaoType: 'A320' }).id
    id = createScheduledFlight(db, {
      aircraftId,
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      scheduledOutUtc: '2031-04-05T07:30:00.000Z',
      flightNumber: '1'
    }).id
    const ipc = fakeIpc()
    registerScheduleHandlers(ipc.ipcMain, db, vi.fn())
    invoke = ipc.invoke
  })

  it('deletes a row whose flight has not arrived here, which could otherwise wait for ever', () => {
    db.update(scheduledFlight).set({ flightUuid: 'not-here' }).where(eq(scheduledFlight.id, id)).run()
    expect(listScheduledFlights(db)[0].state).toBe('flight-not-synced')
    invoke(IpcChannels.scheduleDelete, id)
    expect(listScheduledFlights(db)).toEqual([])
  })

  it('refuses to delete a row that is already gone', () => {
    invoke(IpcChannels.scheduleDelete, id)
    expect(() => invoke(IpcChannels.scheduleDelete, id)).toThrow('no longer on the schedule')
  })
})
