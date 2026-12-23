import { afterEach, expect, it } from 'vitest'
import { menuCollisionPadding } from './window-buttons'

const setOverlay = (value: unknown): void => {
  Object.defineProperty(navigator, 'windowControlsOverlay', { value, configurable: true })
}

afterEach(() => setOverlay(undefined))

it('keeps menus below the window’s buttons', () => {
  setOverlay({ visible: true, getTitlebarAreaRect: () => ({ bottom: 56 }) })
  expect(menuCollisionPadding()).toEqual({ top: 60, right: 10, bottom: 10, left: 10 })
})

it('keeps the usual gap where the page has no buttons over it: a browser, Linux, macOS full screen', () => {
  expect(menuCollisionPadding().top).toBe(10)
  setOverlay({ visible: false, getTitlebarAreaRect: () => ({ bottom: 0 }) })
  expect(menuCollisionPadding().top).toBe(10)
})
