/** Local airline editing and logo preparation. */
import { dialog, nativeImage, type IpcMain } from 'electron'
import { IpcChannels, type NewAirline } from '@shared/ipc'
import { isRetired } from '@shared/aircraft'
import { getLiveAircraftById, updateAircraft } from '../db/aircraft-repo'
import { AIRLINE_LOGO_MAX_BYTES } from '../airlines/stored-logo'
import { CUSTOM_PHOTO_MAX_FILE_BYTES } from '@shared/aircraft-photo'
import { readLimitedFile } from '../db/import-limits'
import {
  airlinesById,
  createAirline,
  updateAirline,
  deleteAirline,
  listAirlines,
  getLiveAirlineById
} from '../db/airline-repo'
import { usedAirlineCodes } from '../airlines/airline-search'
import { t } from '../i18n'
import type { FleetHandlerDeps } from './fleet-handlers'

function checkedText(value: unknown, max: number, pattern?: RegExp): string | null {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || value.length > max || /\p{Cc}/u.test(value))
    throw new Error('Invalid airline field')
  const text = value.trim()
  if (pattern && !pattern.test(text)) throw new Error(t('errors.airlineCode'))
  return text || null
}

/** @param db Local database.
 * @param value The optional airline filter sent by the renderer.
 * @returns All, Personal or a live airline.
 */
export function checkedAirlineFilter(db: FleetHandlerDeps['db'], value: unknown): number | null | undefined {
  if (value === undefined || value === null) return value
  const id = checkedId(value)
  if (!getLiveAirlineById(db, id)) throw new Error('Unknown airline')
  return id
}

function checkedId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw new Error('Invalid airline id')
  return value
}

/** Only the last image prepared here or the saved image can be written back.
 * @param ipc Main process IPC.
 * @param deps Fleet database, dialog parent and sync callback.
 */
export function registerAirlineHandlers(
  ipc: IpcMain,
  { db, window, scheduleBackgroundSync }: Omit<FleetHandlerDeps, 'rescoreLandings'>
): void {
  let picked: string | null = null
  ipc.handle(IpcChannels.fleetAirlines, (_, history: unknown) =>
    history === true ? [...airlinesById(db).values()] : listAirlines(db)
  )
  ipc.handle(IpcChannels.fleetAirlineCodes, (_, icao: unknown, iata: unknown) =>
    usedAirlineCodes(checkedText(icao, 3, /^[A-Z]{3}$/) ?? '', checkedText(iata, 2, /^[A-Z0-9]{2}$/) ?? '')
  )
  ipc.handle(IpcChannels.fleetAirlineLogo, async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: ['openFile'],
      filters: [{ name: t('dialogs.pictures'), extensions: ['jpg', 'jpeg', 'png'] }]
    })
    if (canceled || !filePaths[0]) return null
    const bytes = await readLimitedFile(
      filePaths[0],
      CUSTOM_PHOTO_MAX_FILE_BYTES,
      t('errors.photoFileTooLarge')
    )
    if (
      !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
      !bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    )
      throw new Error(t('errors.photoUnreadable'))
    const image = nativeImage.createFromBuffer(bytes)
    if (image.isEmpty()) throw new Error(t('errors.photoUnreadable'))
    const { width, height } = image.getSize()
    const side = Math.min(width, height)
    const png = image
      .crop({
        x: Math.floor((width - side) / 2),
        y: Math.floor((height - side) / 2),
        width: side,
        height: side
      })
      .resize({ width: 128, height: 128, quality: 'best' })
      .toPNG()
    if (!png.length || png.length > AIRLINE_LOGO_MAX_BYTES) throw new Error(t('errors.photoTooDetailed'))
    picked = 'data:image/png;base64,' + png.toString('base64')
    return picked
  })
  ipc.handle(IpcChannels.fleetAirlineSave, (_, input: NewAirline, id: unknown) => {
    const existing = id === undefined ? undefined : getLiveAirlineById(db, checkedId(id))
    const name = checkedText(input.name, 80)
    const logo = input.logo ?? null
    if (!name || (logo !== null && logo !== picked && logo !== existing?.logo))
      throw new Error('Invalid airline')
    const data = {
      name,
      logo,
      icao: checkedText(input.icao, 3, /^[A-Z]{3}$/),
      iata: checkedText(input.iata, 2, /^[A-Z0-9]{2}$/),
      callsign: checkedText(input.callsign, 40),
      hubIcao: checkedText(input.hubIcao, 4, /^[A-Z0-9]{4}$/),
      colour: checkedText(input.colour, 7, /^#[a-fA-F0-9]{6}$/)
    }
    const saved =
      id === undefined ? createAirline(db, data) : existing && updateAirline(db, { ...data, id: existing.id })
    if (!saved) throw new Error('Unknown airline')
    picked = null
    scheduleBackgroundSync()
    return saved
  })
  ipc.handle(IpcChannels.fleetMoveAircraft, (_, rawIds: unknown, rawAirline: unknown) => {
    const airlineId = checkedId(rawAirline)
    if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > 1000)
      throw new Error('Choose aircraft to move')
    const ids = new Set(rawIds.map(checkedId))
    db.transaction((tx) => {
      for (const id of ids) {
        const plane = getLiveAircraftById(tx, id)
        if (!plane || isRetired(plane)) throw new Error(t('errors.aircraftNotFoundOrRetired', { id }))
        updateAircraft(tx, { id, airlineId })
      }
    })
    scheduleBackgroundSync()
  })
  ipc.handle(IpcChannels.fleetAirlineDelete, (_, id: unknown, keep: unknown) => {
    if (typeof keep !== 'boolean') throw new Error('Invalid aircraft choice')
    deleteAirline(db, checkedId(id), { keepAircraftActive: keep })
    scheduleBackgroundSync()
  })
}
