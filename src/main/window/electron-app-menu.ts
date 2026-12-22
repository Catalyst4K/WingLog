/** Puts the menu app-menu.ts chooses on the running app. */
import { Menu } from 'electron'
import { currentPlatform } from '../platform/platform'
import { applicationMenuTemplate } from './app-menu'

/** Sets the application menu for this operating system. */
export function setApplicationMenu(): void {
  const menu = applicationMenuTemplate(currentPlatform())
  Menu.setApplicationMenu(menu ? Menu.buildFromTemplate(menu) : null)
}
