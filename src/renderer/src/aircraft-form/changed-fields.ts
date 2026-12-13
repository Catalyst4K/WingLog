/**
 * What saving an edit sends: only the fields the pilot changed. Sending the whole form back would put a value back that another computer
 * changed while the form was open, and sync would then carry the old value on as a new edit.
 */
import type { Aircraft, NewAircraft } from '@shared/ipc'

/**
 * The fields of `saving` that differ from what the form opened with.
 *
 * @param opened What the form would have sent the moment it opened.
 * @param saving What it would send now.
 * @param current The aircraft as it is now, for the two fields a save must always carry.
 * @returns The registration and type, and every field the pilot changed.
 */
export function changedFields(opened: NewAircraft, saving: NewAircraft, current: Aircraft): NewAircraft {
  const changed = Object.entries(saving).filter(([key, value]) => value !== opened[key as keyof NewAircraft])
  return {
    registration: current.registration,
    icaoType: current.icaoType,
    ...Object.fromEntries(changed)
  }
}
