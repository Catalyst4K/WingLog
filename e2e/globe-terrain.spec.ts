import { expect, test, type Page } from '@playwright/test'
import { projectPoint, type LonLat } from '../src/renderer/src/globe/globe-geometry'
import { launchApp } from './launch-app'
import { resizeWindow } from './resize-window'

/** The Himalayas, and the flat Ganges plain in India just south of them. */
const MOUNTAINS: LonLat = [85, 29.5]
const PLAIN: LonLat = [80, 26.8]
/** Half the side of the square looked at round each place, in CSS pixels: about a degree of the globe. */
const HALF_SIDE_PX = 5

/**
 * How rough the land looks at a place: the spread (standard deviation) of its brightness on the canvas, of 255.
 *
 * @param window The app's page, on a wide Home.
 * @param place Where to look.
 * @returns The spread, near 0 for flat land.
 */
async function roughnessAt(window: Page, place: LonLat): Promise<number> {
  const globe = window.getByTestId('route-globe')
  const numbers = async (name: string): Promise<number[]> =>
    ((await globe.getAttribute(name)) ?? '').split(' ').map(Number)
  const [lambda, phi] = await numbers('data-view')
  const [cx, cy, r] = await numbers('data-frame')
  const { point } = projectPoint(place, { cx, cy, r, rotation: [lambda, phi] })
  return globe.evaluate(
    (canvas: HTMLCanvasElement, { x, y, half }) => {
      const ratio = canvas.width / canvas.clientWidth
      const side = Math.round(half * 2 * ratio)
      const ctx = canvas.getContext('2d')!
      const { data } = ctx.getImageData(
        Math.round((x - half) * ratio),
        Math.round((y - half) * ratio),
        side,
        side
      )
      const greens = Array.from({ length: side * side }, (_, i) => data[i * 4 + 1])
      const mean = greens.reduce((sum, green) => sum + green, 0) / greens.length
      return Math.sqrt(greens.reduce((sum, green) => sum + (green - mean) ** 2, 0) / greens.length)
    },
    { x: point[0], y: point[1], half: HALF_SIDE_PX }
  )
}

/**
 * Turns Home's globe from its opening view to look at Asia, so a terrain that didn't turn with it would show.
 *
 * @param window The app's page.
 */
async function turnToAsia(window: Page): Promise<void> {
  await window.mouse.move(800, 500)
  await window.mouse.down()
  await window.mouse.move(420, 500, { steps: 5 })
  await window.mouse.up()
  const view = await window.getByTestId('route-globe').getAttribute('data-view')
  expect(Number(view?.split(' ')[0])).toBeLessThan(-40)
}

test('the globe on Home has mountains where the mountains are, and flat land where there is no WebGL2', async () => {
  const { app, window, cleanup } = await launchApp()
  try {
    await resizeWindow(app, 1280, 822)
    const globe = window.getByTestId('route-globe')
    await expect(globe).toHaveAttribute('data-relief', 'true')
    await turnToAsia(window)
    const mountains = await roughnessAt(window, MOUNTAINS)
    const plain = await roughnessAt(window, PLAIN)
    expect(mountains).toBeGreaterThan(5)
    expect(mountains).toBeGreaterThan(plain * 3)

    await window.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
        return args[0] === 'webgl2' ? null : Reflect.apply(getContext, this, args)
      } as typeof getContext
    })
    await window.reload()
    await expect(globe).toHaveAttribute('data-relief', 'false')
    await turnToAsia(window)
    const flat = await roughnessAt(window, MOUNTAINS)
    expect(flat).toBeLessThan(2)
  } finally {
    await cleanup()
  }
})
