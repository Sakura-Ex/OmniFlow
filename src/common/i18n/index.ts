import { useSyncExternalStore } from 'react'
import { en, zhCN } from './messages'
import type { UiTranslationKey } from './messages'

export type { UiTranslationKey } from './messages'

/** Supported application UI locales. */
const locales = ['zh-CN', 'en'] as const
/** Language tag accepted by the UI message catalog. */
export type Locale = (typeof locales)[number]

/** Named values substituted into UI message placeholders. */
export type TranslationParams = Record<string, string | number>

const storageKey = 'omniflow.ui.locale'
const listeners = new Set<() => void>()

/** Read the saved UI language without requiring browser storage availability.
 * @returns Saved language, or Chinese by default.
 */
function readLocale(): Locale {
  try {
    return globalThis.localStorage.getItem(storageKey) === 'en' ? 'en' : 'zh-CN'
  } catch {
    return 'zh-CN'
  }
}

let locale: Locale = readLocale()

/** Keep assistive technology's document language aligned with the locale owner. */
function syncDocumentLanguage(): void {
  if (typeof document !== 'undefined') document.documentElement.lang = locale
}
syncDocumentLanguage()

/** Return the currently selected UI language.
 * @returns Current UI language.
 */
export function getLocale(): Locale {
  return locale
}

/** Change UI language and persist it when browser storage is available.
 * @param next Supported UI language.
 */
export function setLocale(next: Locale): void {
  if (!locales.includes(next)) return
  if (next === locale) return
  locale = next
  syncDocumentLanguage()
  try {
    globalThis.localStorage.setItem(storageKey, next)
  } catch {
    // Private browsing or blocked storage must not prevent language changes.
  }
  listeners.forEach(listener => listener())
}

/** Resolve a UI message, falling back to Chinese and then the key itself.
 * @param key Typed UI message key; never a resource ID.
 * @param paramsOrLanguage Named values, or a language for backwards-compatible lookup.
 * @param language Optional explicit language for non-React callers.
 * @returns Localized UI label.
 */
export function t(
  key: UiTranslationKey,
  paramsOrLanguage?: TranslationParams | Locale,
  language: Locale = locale,
): string {
  const selected = typeof paramsOrLanguage === 'string' ? paramsOrLanguage : language
  const primary: Partial<Record<UiTranslationKey, string>> = selected === 'en' ? en : zhCN
  const message = primary[key] || zhCN[key] || key
  const params = typeof paramsOrLanguage === 'object' ? paramsOrLanguage : {}
  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : placeholder,
  )
}

/**
 * Subscribe to locale changes.
 * @param listener - Callback notified after changing the language.
 * @returns Callback that unsubscribes the listener.
 */
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Subscribe a component to UI language changes.
 * @returns Current locale, localized lookup, and language setter.
 */
export function useTranslation() {
  const language = useSyncExternalStore(subscribe, getLocale, () => 'zh-CN' as const)
  return {
    locale: language,
    setLocale,
    /**
     * Translate a message using the selected locale.
     * @param key - Translation key.
     * @param params - Optional interpolation values.
     * @returns Localized message with any provided replacements.
     */
    t: (key: UiTranslationKey, params?: TranslationParams) => t(key, params, language),
  }
}
