import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodePng } from '../../../scripts/decode-png'

// The page saved to a phone's Home Screen: the icon, name and full-screen mode come from these files, which nothing else exercises.
const folder = join(__dirname, '..', '..', 'lan-client')
const html = readFileSync(join(folder, 'index.html'), 'utf8')
const manifest = JSON.parse(readFileSync(join(folder, 'public', 'manifest.webmanifest'), 'utf8')) as {
  name: string
  start_url: string
  display: string
  icons: { src: string; sizes: string }[]
}

// Decoding checks it is a real PNG, not just a file of the right name.
function pngSize(path: string): { width: number; height: number } {
  const { width, height } = decodePng(readFileSync(path))
  return { width, height }
}

describe('Home Screen web app', () => {
  it('links the manifest and a 180 px touch icon that exist, and names the app WingLog', () => {
    expect(html).toContain('<link rel="manifest" href="./manifest.webmanifest" />')
    expect(html).toContain('<link rel="apple-touch-icon" href="./apple-touch-icon.png" />')
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="WingLog" />')
    expect(pngSize(join(folder, 'public', 'apple-touch-icon.png'))).toEqual({ width: 180, height: 180 })
  })

  it('opens full screen at the page itself, with icons of the sizes it claims', () => {
    expect(manifest).toMatchObject({ name: 'WingLog', start_url: './', display: 'standalone' })
    for (const icon of manifest.icons) {
      const path = join(folder, 'public', icon.src.replace('./', ''))
      expect(existsSync(path), icon.src).toBe(true)
      const [width] = icon.sizes.split('x').map(Number)
      expect(pngSize(path)).toEqual({ width, height: width })
    }
  })

  it('shows the v2 logo: the plan-magenta bar, and a touch icon of opaque ink with a paper W', () => {
    // The bar sits at 24.5% down the middle of the mark, drawn the same way at every size.
    for (const name of ['icon-192.png', 'icon-512.png']) {
      const icon = decodePng(readFileSync(join(folder, 'public', name)))
      expect(icon.pixel(icon.width / 2, Math.floor(icon.height * 0.245)).hex, name).toBe('#B3146F')
      expect(icon.pixel(0, 0).alpha, name).toBe(0)
    }
    const touch = decodePng(readFileSync(join(folder, 'public', 'apple-touch-icon.png')))
    expect(touch.pixel(touch.width / 2, Math.floor(touch.height * 0.245)).hex).toBe('#B3146F')
    // iOS fills transparent pixels black and rounds the corners itself, so every corner must be opaque. In dark mode it also
    // turned a paper background black, and the ink W with it (flight-447-notes D2), so the background is the page's dark ink.
    const last = touch.width - 1
    for (const [x, y] of [
      [0, 0],
      [last, 0],
      [0, last],
      [last, last]
    ]) {
      expect(touch.pixel(x, y), `corner ${x},${y}`).toEqual({ hex: '#141413', alpha: 255 })
    }
    // The W (the lower part of the mark, below the bar) is drawn in paper: a dark W on the ink would have none of it.
    let paper = 0
    for (let y = Math.floor(touch.height * 0.4); y < Math.floor(touch.height * 0.8); y++) {
      for (let x = Math.floor(touch.width * 0.2); x < Math.floor(touch.width * 0.8); x++) {
        const { hex, alpha } = touch.pixel(x, y)
        expect(alpha, `pixel ${x},${y}`).toBe(255)
        if (hex === '#EBE8DE') paper++
      }
    }
    expect(paper).toBeGreaterThan(1000)
  })

  it('lets the page extend under the status bar, and pads for it with extra room below the blurred band iOS draws there', () => {
    expect(html).toContain('viewport-fit=cover')
    const app = readFileSync(join(folder, 'LanApp.tsx'), 'utf8')
    const css = readFileSync(join(folder, 'lan.css'), 'utf8')
    expect(app).toContain('lan-shell')
    expect(css).toMatch(/\.lan-shell\s*\{\s*padding-top: env\(safe-area-inset-top/)
    expect(css).toMatch(
      /@media \(display-mode: standalone\)\s*\{\s*\.lan-shell\s*\{\s*padding-top: calc\(env\(safe-area-inset-top/
    )
  })

  it('keeps the map’s (i) in its corner when its text is open', () => {
    const css = readFileSync(join(folder, 'lan.css'), 'utf8')
    expect(css).toMatch(
      /\.maplibregl-compact-show \.maplibregl-ctrl-attrib-button\s*\{\s*inset: -6px -6px auto auto;/
    )
  })

  it('draws the (i) as a small circle that clears the readout, with a full-size touch button over it', () => {
    const css = readFileSync(join(folder, 'lan.css'), 'utf8')
    expect(css).toMatch(
      /\.maplibregl-ctrl-attrib\.maplibregl-compact\s*\{[^}]*min-width: 32px;[^}]*min-height: 32px;/
    )
    // The button is 44 px (the touch minimum) and reaches 6 px past the 32 px circle on every side: nothing is drawn out there.
    expect(css).toMatch(
      /#root \.maplibregl-ctrl-attrib-button\s*\{\s*inset: -6px;\s*width: 44px;\s*height: 44px;/
    )
  })

  it('shows no focus ring on the map (i) after a tap, which MapLibre draws blue and the dark theme turns orange', () => {
    const css = readFileSync(join(folder, 'lan.css'), 'utf8')
    expect(css).toMatch(
      /#root \.maplibregl-ctrl-attrib-button:focus,[^{]*:active\s*\{\s*box-shadow: none;\s*outline: none;\s*-webkit-tap-highlight-color: transparent;/
    )
  })

  it('takes the same ring off the desktop map, where the dark theme turns it orange too', () => {
    const css = readFileSync(join(folder, '..', 'renderer', 'src', 'index.css'), 'utf8')
    expect(css).toMatch(/\.maplibregl-ctrl-attrib-button:focus-visible\s*\{\s*box-shadow: none;/)
  })

  it('paints nothing on the (i) button itself: its 44 px is the touch target, and the dark theme would fill it as a big disc over the bar', () => {
    const css = readFileSync(join(folder, 'lan.css'), 'utf8')
    expect(css).toMatch(/#root \.maplibregl-ctrl-attrib-button\s*\{[^}]*background-color: transparent;/)
  })
})
