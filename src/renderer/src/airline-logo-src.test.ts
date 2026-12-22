import { describe, expect, it } from 'vitest'
import { logoSrc } from './airline-logo-src'

describe('logoSrc', () => {
  it('takes the bundled logo, and otherwise asks the image service with the code encoded', () => {
    expect(logoSrc({ './airline-logos/KA.png': 'data:image/png;base64,AA' }, 'ka')).toBe(
      'data:image/png;base64,AA'
    )
    expect(logoSrc({}, '../x?')).toBe('https://images.kiwi.com/airlines/32/..%2FX%3F.png')
  })
})
