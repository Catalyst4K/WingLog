import { expect, test, type Page } from '@playwright/test'
import { launchApp } from './launch-app'

/**
 * The opacity of the globe's canvas at its middle, 0 to 255: 255 once a globe is drawn there.
 *
 * @param window The app's page.
 * @returns The opacity.
 */
function opacityAtMiddle(window: Page): Promise<number> {
  return window.getByTestId('route-globe').evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!
    return ctx.getImageData(Math.round(canvas.width / 2), Math.round(canvas.height / 2), 1, 1).data[3]
  })
}

test('the globe on Home has terrain, and is still drawn, flat, where there is no WebGL2', async () => {
  const { window, cleanup } = await launchApp()
  try {
    const globe = window.getByTestId('route-globe')
    await expect(globe).toHaveAttribute('data-relief', 'true')
    expect(await opacityAtMiddle(window)).toBe(255)

    await window.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
        return args[0] === 'webgl2' ? null : Reflect.apply(getContext, this, args)
      } as typeof getContext
    })
    await window.reload()
    await expect(globe).toHaveAttribute('data-relief', 'false')
    await expect.poll(() => opacityAtMiddle(window)).toBe(255)
  } finally {
    await cleanup()
  }
})
