// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { button, click, mount } from '../../tests/helpers/reactDom'
import { useTheme } from './useTheme'

/**
 * Render the active theme and toggle it through the production hook.
 * @returns The current theme label wrapped in a toggle button.
 */
function ThemeConsumer() {
  const { theme, toggleTheme } = useTheme()
  return <button onClick={toggleTheme}>{theme}</button>
}

beforeEach(() => {
  window.localStorage.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
})

it.each(['light', 'dark', 'invalid', null])(
  'loads a safe preference and persists toggles: %s',
  saved => {
    if (saved !== null) window.localStorage.setItem('omniflow.theme.v1', saved)
    const expected = saved === 'light' ? 'light' : 'dark'
    mount(<ThemeConsumer />)
    expect(document.documentElement.dataset.theme).toBe(expected)
    click(button(expected))
    const next = expected === 'light' ? 'dark' : 'light'
    expect(document.documentElement.dataset.theme).toBe(next)
    expect(window.localStorage.getItem('omniflow.theme.v1')).toBe(next)
  },
)

it.each(['getItem', 'setItem', 'storage-access'] as const)(
  'keeps mounted UI and toggling usable when %s throws',
  failure => {
    const error = new DOMException('Preference storage unavailable', 'SecurityError')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    if (failure === 'storage-access') {
      vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw error
      })
    } else {
      vi.spyOn(Storage.prototype, failure).mockImplementation(() => {
        throw error
      })
    }
    mount(<ThemeConsumer />)
    expect(document.documentElement.dataset.theme).toBe('dark')
    click(button('dark'))
    expect(document.documentElement.dataset.theme).toBe('light')
    click(button('light'))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Theme preference'), error)
  },
)
