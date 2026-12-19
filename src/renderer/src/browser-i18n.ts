/** Match the page language to the active catalogue for font selection and screen readers. */
import i18n from './i18n'

document.documentElement.lang = i18n.language
i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language
})
