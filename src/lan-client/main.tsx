/** The second-screen page's entry point: links to the PC and mounts the page. Not covered by unit tests; the acceptance test loads the real build. */

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import i18n from 'i18next'
import { resolveAppLanguage } from '@shared/app-language'
import '@/browser-i18n'
import './lan.css'
import { LanApp } from './LanApp'
import { deviceNameFrom } from './device-name'
import { LanConnection } from '@shared/lan-connection'
import { takeScannedCode } from './pairing-link'
import { createTokenStore, isHomeScreenApp } from './token-store'
import { installWindowShim } from './window-shim'
import { RenderErrorContext } from '@/render-error'

const store = createTokenStore({
  storage: () => localStorage,
  page: document,
  homeScreen: isHomeScreenApp(window)
})

document.documentElement.classList.toggle('dark', matchMedia('(prefers-color-scheme: dark)').matches)
i18n.changeLanguage(resolveAppLanguage('system', navigator.language)).catch(() => undefined)

const link = new LanConnection(
  `ws://${location.host}/live`,
  store,
  (url) => new WebSocket(url),
  deviceNameFrom(navigator.userAgent)
)
installWindowShim(link)
// This page has no IPC to the log: a part of a page that failed to draw is told to the PC like any other script error.
const reportRenderError = (name: string, error: unknown): void =>
  link.report(
    'script-error',
    'Render error in ' + name + ': ' + (error instanceof Error ? error.message : String(error))
  )
link.start()
// A scanned QR code carries the pairing code in the address: used once, and taken out of the address bar.
takeScannedCode({ location, history }, link)
// A scan that opens the address in a tab already showing the page changes only the fragment, so the page is not loaded again.
window.addEventListener('hashchange', () => takeScannedCode({ location, history }, link))
// A locked phone suspends the page and its socket: reconnect as soon as it is back, and when the network returns.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') link.resume()
})
window.addEventListener('online', () => link.resume())
window.addEventListener('pageshow', () => link.resume())

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <RenderErrorContext.Provider value={reportRenderError}>
      <LanApp link={link} />
    </RenderErrorContext.Provider>
  </StrictMode>
)
