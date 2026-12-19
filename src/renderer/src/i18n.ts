/**
 * i18next bootstrap (docs/plans/v1-2.md Part 3) — initialized once, as a side-effecting
 * import from main.tsx, before the app renders. Plain JSON catalogues, no build-time
 * compiler/macro step (decisions.md — the reason react-i18next + i18next was
 * chosen over lingui). Native dialogs and main-process errors use a separate instance in src/main/i18n.ts.
 */

import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en/common.json'
import de from './locales/de/common.json'
import es from './locales/es/common.json'
import fr from './locales/fr/common.json'
import it from './locales/it/common.json'
import ru from './locales/ru/common.json'
import nlNL from './locales/nl-NL/common.json'
import nlBE from './locales/nl-BE/common.json'
import ptBR from './locales/pt-BR/common.json'
import uk from './locales/uk/common.json'
import ja from './locales/ja/common.json'
import ko from './locales/ko/common.json'
import zhHK from './locales/zh-HK/common.json'
import zhCN from './locales/zh-CN/common.json'
import zhTW from './locales/zh-TW/common.json'

// init() with bundled resources finishes synchronously and has nothing to reject; this file is also
// compiled for node tests, where report-error.ts (window) isn't available.
// eslint-disable-next-line @typescript-eslint/no-floating-promises -- cannot reject: all resources are bundled
void i18n.use(initReactI18next).init({
  resources: {
    en: { common: en },
    de: { common: de },
    es: { common: es },
    fr: { common: fr },
    it: { common: it },
    ru: { common: ru },
    'nl-NL': { common: nlNL },
    'nl-BE': { common: nlBE },
    'pt-BR': { common: ptBR },
    uk: { common: uk },
    ja: { common: ja },
    ko: { common: ko },
    'zh-HK': { common: zhHK },
    'zh-CN': { common: zhCN },
    'zh-TW': { common: zhTW }
  },
  // Real language is set once App.tsx has read the persisted AppLanguage setting and
  // resolved it against the OS locale (app-language.ts's resolveAppLanguage) — English is
  // just this module's own load-time default, not a claim about what the user will see.
  lng: 'en',
  fallbackLng: 'en',
  defaultNS: 'common',
  interpolation: { escapeValue: false }, // React already escapes; double-escaping mangles apostrophes etc.
  returnNull: false,
  // All resources are bundled upfront (no backend/lazy loader), so there's nothing to
  // suspend for — avoids every translated component needing its own Suspense boundary, in
  // both the real app and every renderer test.
  react: { useSuspense: false }
  // No initAsync/initImmediate setting needed here: i18next only defers init to a
  // setTimeout when it has no bundled `resources` to load synchronously from (see its own
  // init()) — since every catalogue above is already in memory, init() always finishes
  // synchronously on its own, avoiding a race where a component could render (in a test, or
  // on real app startup) before translations are ready.
})

export default i18n
