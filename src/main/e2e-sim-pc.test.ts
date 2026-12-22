import { afterEach, describe, expect, it, vi } from 'vitest'
import { canHostApp } from './e2e-sim-pc'

const state = vi.hoisted(() => ({ packaged: false, profile: true, windows: false }))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return state.packaged
    },
    commandLine: { hasSwitch: (name: string) => name === 'user-data-dir' && state.profile }
  }
}))
vi.mock('./platform/platform', () => ({ canHostSim: () => state.windows }))

describe('canHostApp', () => {
  afterEach(() => {
    Object.assign(state, { packaged: false, profile: true, windows: false })
    vi.unstubAllEnvs()
  })

  it('is true on a computer that can host the sim', () => {
    state.windows = true
    state.packaged = true
    expect(canHostApp()).toBe(true)
  })

  it('lets a test launch with its own profile act as the sim PC', () => {
    vi.stubEnv('WINGLOG_E2E_SIM_PC', '1')
    expect(canHostApp()).toBe(true)
  })

  it('is false elsewhere without the request', () => {
    vi.stubEnv('WINGLOG_E2E_SIM_PC', '')
    expect(canHostApp()).toBe(false)
  })

  it.each([
    ['an installed app', { packaged: true }],
    ['the user’s own profile', { profile: false }]
  ])('ignores the request in %s', (_what, change) => {
    vi.stubEnv('WINGLOG_E2E_SIM_PC', '1')
    Object.assign(state, change)
    expect(canHostApp()).toBe(false)
  })
})
