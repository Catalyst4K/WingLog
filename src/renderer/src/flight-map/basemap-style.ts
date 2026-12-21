/**
 * Recolours OpenFreeMap's hosted `positron` and `dark` base styles to the paper and ink palette (winglog-backend docs/plans/v2-design.md,
 * "The map", spike S1): same tiles, our colours, applied once the style has loaded. Both styles are already close to greyscale, so only
 * the ground, the water (blue), the parks and woods (green), the land-use areas and the place and water labels change; roads, buildings and the airport layers stay as the
 * style draws them. Best-effort like `applyLabelStyle`: it is a third-party style with no version pin, so a missing layer or a changed
 * shape leaves that layer, or the whole map, as the style drew it.
 */
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { StyleLayerLike } from '../map-labels'
import { basemapTones, mapPalette, type MapPalette } from './map-palette'

const WATER_FILL = /^water$/
const GREEN_FILL = /^(park|landcover_(wood|grass))/
const LAND_USE_FILL = /^(landcover_(?!ice)|landuse_)/

/**
 * @param layer One layer of the style.
 * @param palette The map's colours.
 * @returns The paint properties to set on it, or none when the layer is left as the style drew it.
 */
function paintFor(layer: StyleLayerLike, palette: MapPalette): Record<string, string> {
  const styled = palette.styled[layer.id]
  if (styled) return styled
  if (layer.type === 'background') return { 'background-color': palette.land }
  if (layer.type === 'fill' && WATER_FILL.test(layer.id)) return { 'fill-color': palette.sea }
  if (layer.type === 'fill' && GREEN_FILL.test(layer.id)) return { 'fill-color': palette.green }
  if (layer.type === 'fill' && LAND_USE_FILL.test(layer.id)) return { 'fill-color': palette.area }
  if (layer.type === 'line' && layer.id === 'waterway') return { 'line-color': palette.sea }
  if (layer.type === 'symbol' && layer.layout?.['text-field'] !== undefined)
    return { 'text-color': palette.quiet, 'text-halo-color': palette.halo }
  return {}
}

type BasemapClock = (minute: number | null) => void

/**
 * Paints the base style and returns an updater scoped to its time-dependent paints.
 *
 * @param map The map, its style loaded.
 * @param dark Whether the dark theme is on.
 * @returns The updater for this style, if the hosted layers are available.
 */
export function recolourBasemap(map: MapLibreMap, dark: boolean): BasemapClock | undefined {
  const palette = mapPalette(dark)
  let layers
  try {
    layers = map.getStyle().layers
  } catch {
    return undefined
  }
  for (const layer of layers) {
    try {
      for (const [property, colour] of Object.entries(paintFor(layer as StyleLayerLike, palette)))
        map.setPaintProperty(layer.id, property as never, colour as never)
    } catch {
      // Leave this layer as the style drew it.
    }
  }

  const ground = layers.filter((layer) => layer.type === 'background')
  const water = layers.find((layer) => layer.type === 'fill' && WATER_FILL.test(layer.id))
  const waterway = layers.find((layer) => layer.type === 'line' && layer.id === 'waterway')
  const waterPaint = water?.type === 'fill' ? water.paint : undefined
  let previous = basemapTones(dark, null)
  const repaint = (next: ReturnType<typeof basemapTones>): void => {
    if (next.land.toLowerCase() !== previous.land.toLowerCase()) {
      for (const layer of ground) map.setPaintProperty(layer.id, 'background-color', next.land)
    }
    if (next.sea.toLowerCase() !== previous.sea.toLowerCase()) {
      if (water) map.setPaintProperty(water.id, 'fill-color', next.sea)
      if (waterway) map.setPaintProperty(waterway.id, 'line-color', next.sea)
    }
    if (water && next.coast !== previous.coast) {
      map.setPaintProperty(water.id, 'fill-outline-color', next.coast ?? waterPaint?.['fill-outline-color'])
      // MapLibre only draws a fill's outline with antialiasing enabled. The hosted dark style disables it.
      if (waterPaint?.['fill-antialias'] === false && Boolean(next.coast) !== Boolean(previous.coast)) {
        map.setPaintProperty(water.id, 'fill-antialias', next.coast !== undefined)
      }
    }
  }
  return (minute) => {
    const next = basemapTones(dark, minute)
    try {
      repaint(next)
      previous = next
    } catch {
      // MapLibre refuses while it rebuilds a style (the graphics card was reset). The next minute, or the style loading, paints it.
    }
  }
}
