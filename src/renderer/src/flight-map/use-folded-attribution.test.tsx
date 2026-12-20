import { renderHook } from '@testing-library/react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { describe, expect, it } from 'vitest'
import { useFoldedAttribution } from './use-folded-attribution'

/**
 * A map whose container holds MapLibre's attribution as a `compact: true` control starts (compact and open), with an `idle`
 * event the test fires by hand.
 * @returns The map's ref, the attribution element, and a function that fires `idle`.
 */
function fakeMap(): { ref: { current: MapLibreMap }; attribution: HTMLElement; idle: () => void } {
  const container = document.createElement('div')
  const attribution = document.createElement('details')
  attribution.className = 'maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show'
  container.appendChild(attribution)
  const listeners = new Set<() => void>()
  const map = {
    getContainer: () => container,
    once: (_: string, listener: () => void) => listeners.add(listener),
    off: (_: string, listener: () => void) => listeners.delete(listener)
  }
  const idle = (): void => {
    const now = [...listeners]
    listeners.clear()
    now.forEach((listener) => listener())
  }
  return { ref: { current: map as unknown as MapLibreMap }, attribution, idle }
}

describe('useFoldedAttribution', () => {
  it("folds a page map's attribution to its button once the ready map first settles, and only then", () => {
    const { ref, attribution, idle } = fakeMap()
    const { rerender } = renderHook(({ ready }) => useFoldedAttribution(ref, ready, true), {
      initialProps: { ready: false }
    })
    idle()
    expect(attribution).toHaveClass('maplibregl-compact-show')
    rerender({ ready: true })
    expect(attribution).toHaveClass('maplibregl-compact-show')
    idle()
    expect(attribution).not.toHaveClass('maplibregl-compact-show')
    expect(attribution).toHaveClass('maplibregl-compact')
    // The ⓘ button opens it again, and a later settle leaves it open.
    attribution.classList.add('maplibregl-compact-show')
    idle()
    expect(attribution).toHaveClass('maplibregl-compact-show')
  })

  it("leaves any other map's attribution as MapLibre has it", () => {
    const { ref, attribution, idle } = fakeMap()
    renderHook(() => useFoldedAttribution(ref, true, false))
    idle()
    expect(attribution).toHaveClass('maplibregl-compact-show')
  })
})
