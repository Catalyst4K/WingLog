import { describe, expect, it } from 'vitest'
import { applicationMenuTemplate } from './app-menu'

describe('applicationMenuTemplate', () => {
  it('gives macOS the system menus that carry copy and paste, and no View menu', () => {
    expect(applicationMenuTemplate('darwin')?.map((item) => item.role)).toEqual([
      'appMenu',
      'editMenu',
      'windowMenu'
    ])
  })

  it.each(['win32', 'linux'] as const)('gives %s no menu', (platform) => {
    expect(applicationMenuTemplate(platform)).toBeNull()
  })
})
