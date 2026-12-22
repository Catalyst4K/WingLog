import 'i18next'

declare module 'i18next' {
  interface CustomTypeOptions {
    // i18next 27 turns this on by default. It makes `t` demand a variables object, so a plain
    // `(key, options?) => string` helper no longer accepts `t`. WingLog's catalogues are not typed,
    // so the check could not name a missing variable anyway.
    strictInterpolationChecks: false
  }
}
