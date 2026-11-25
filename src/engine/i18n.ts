import es from '../i18n/es.json'

/**
 * Idioma único: CHIRUZ se juega en español. Se conserva la interfaz `t(key, vars)` para que
 * la UI y la lógica no tengan literals de texto, y para poder añadir otro idioma sin reescribir nada.
 */
export type Dictionary = Record<string, string>
export type Locale = 'es'

export const LOCALES: Locale[] = ['es']
const DICTIONARIES: Record<Locale, Dictionary> = { es }

export function detectLocale(): Locale {
  return 'es'
}

export class I18n {
  locale: Locale = 'es'
  private listeners = new Set<(locale: Locale) => void>()

  constructor() {
    if (typeof document !== 'undefined') document.documentElement.lang = this.locale
  }

  /** Busca `key` y sustituye los marcadores `{nombre}`. Una clave ausente se pinta tal cual. */
  t(key: string, vars: Record<string, string | number> = {}): string {
    const text = DICTIONARIES[this.locale][key] ?? key
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`))
  }

  /** Único idioma posible: se acepta por compatibilidad con los ajustes guardados. */
  set(locale: Locale): void {
    if (locale === this.locale) return
    this.locale = locale
    if (typeof document !== 'undefined') document.documentElement.lang = locale
    for (const fn of this.listeners) fn(locale)
  }

  has(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(DICTIONARIES[this.locale], key)
  }

  onChange(fn: (locale: Locale) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}

export const DICTIONARY_KEYS = { es: Object.keys(es) }
