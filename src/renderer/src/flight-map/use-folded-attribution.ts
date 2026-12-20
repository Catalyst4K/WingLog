/** Folds MapLibre's attribution to its ⓘ button on a page's map, where the open strip would run under the readout. */

import { useEffect, type RefObject } from 'react'
import type { Map as MapLibreMap } from 'maplibre-gl'

/**
 * On a page's map (Track, full bleed), starts MapLibre's attribution folded to its ⓘ button. A `compact: true` control starts
 * open and folds itself only on the first drag (map-layers.ts); open, it runs under the readout. Folding it once the map first
 * settles (its sources loaded, so the attribution's text and classes are in place) is what that first drag would do: the
 * button still opens it, and nothing re-opens it by itself.
 * @param mapRef The map.
 * @param mapReady Whether the map has loaded.
 * @param page Whether this is a page's map. Other maps keep MapLibre's own behaviour.
 */
export function useFoldedAttribution(
  mapRef: RefObject<MapLibreMap | null>,
  mapReady: boolean,
  page: boolean
): void {
  useEffect(() => {
    const map = mapRef.current
    if (!page || !mapReady || !map) return undefined
    const fold = (): void => {
      map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
    }
    map.once('idle', fold)
    return () => {
      map.off('idle', fold)
    }
  }, [mapRef, mapReady, page])
}
