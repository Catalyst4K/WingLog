import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The glass tokens are the spec in glass-shell.md step 1 (from the round 4 kit; the plan is in DevVault). A CSS file can't be rendered in a test, so this reads
// the source and checks each theme's block holds the values the design fixed.
const css = readFileSync('src/renderer/src/index.css', 'utf8')

/** The text of the first top-level block opened by `selector`. */
function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  expect(start).toBeGreaterThan(-1)
  return css.slice(start, css.indexOf('\n}', start))
}

describe('glass tokens in index.css', () => {
  it('sets the light panel, edges, shadow and solid fill, and a dark hairline-over-sky --border', () => {
    const light = block(':root')
    expect(light).toContain('--glass-panel: rgba(255, 254, 251, 0.54)')
    expect(light).toContain('--glass-edge: rgba(255, 255, 255, 0.72)')
    expect(light).toContain('--glass-top-edge: rgba(255, 255, 255, 0.9)')
    expect(light).toContain('--glass-shadow: 0 8px 28px rgba(40, 50, 60, 0.16)')
    expect(light).toContain('--glass-solid: rgba(255, 254, 251, 0.94)')
    expect(light).toContain('--border: rgba(22, 21, 18, 0.13)')
  })

  it('sets the dark panel, edges, shadow and solid fill, and its hairline', () => {
    const dark = block('.dark')
    expect(dark).toContain('--glass-panel: rgba(26, 27, 30, 0.68)')
    expect(dark).toContain('--glass-edge: rgba(255, 255, 255, 0.09)')
    expect(dark).toContain('--glass-top-edge: rgba(255, 255, 255, 0.1)')
    expect(dark).toContain('--glass-shadow: 0 10px 30px rgba(0, 0, 0, 0.5)')
    expect(dark).toContain('--glass-solid: rgba(26, 27, 30, 0.94)')
    expect(dark).toContain('--border: rgba(241, 238, 230, 0.12)')
  })

  it('leaves the control outline (--input) as it was', () => {
    expect(block(':root')).toContain('--input: #aaa392')
    expect(block('.dark')).toContain('--input: #55534d')
  })

  it('defines glass-panel and glass-solid: 10 px corners, a 1 px edge, an inset top edge and the 14 px blur', () => {
    for (const [name, fill] of [
      ['glass-panel', '--glass-panel'],
      ['glass-solid', '--glass-solid']
    ]) {
      const utility = block(`@utility ${name}`)
      expect(utility).toContain(`background: var(${fill})`)
      expect(utility).toContain('border: 1px solid var(--glass-edge)')
      expect(utility).toContain('border-radius: 10px')
      expect(utility).toContain('inset 0 1px 0 var(--glass-top-edge)')
      expect(utility).toContain('var(--glass-shadow)')
      expect(utility).toContain('backdrop-filter: blur(14px) saturate(1.2)')
    }
  })
})
