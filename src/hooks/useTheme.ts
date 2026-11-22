import { useCallback, useEffect, useState } from 'react'
import type { ValueOf } from '@/common/types/common'

/** Constant map of available theme mode identifiers. */
export const ThemeMode = {
  Dark: 'dark',
  Light: 'light',
} as const satisfies Record<string, string>

/** Supported visual preference, independent of document state. */
export type ThemeMode = ValueOf<typeof ThemeMode>

const DEFAULT_STORAGE_KEY = 'omniflow.theme.v1'

/**
 * Persists and toggles a dark/light theme via localStorage.
 *
 * @param storageKey localStorage key used to persist the theme choice
 *                   (defaults to `'omniflow.theme.v1'`).
 * @returns An object with the current `theme` value, a `setTheme` setter,
 *          and a `toggleTheme` function that switches between dark and light.
 */
export function useTheme(storageKey: string = DEFAULT_STORAGE_KEY) {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window === 'undefined') return 'dark'
    try {
      const savedTheme = window.localStorage.getItem(storageKey)
      return savedTheme === 'light' ? 'light' : 'dark'
    } catch (error) {
      console.warn('Theme preference could not be read; using the default theme.', error)
      return 'dark'
    }
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem(storageKey, theme)
    } catch (error) {
      // A blocked optional preference must not undo the usable in-memory choice.
      console.warn('Theme preference could not be saved; keeping it for this session.', error)
    }
  }, [storageKey, theme])

  /** Switch between light and dark themes. */
  const toggleTheme = useCallback(() => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))
  }, [])

  return {
    theme,
    setTheme,
    toggleTheme,
  }
}
