import type { ShortcutKey } from '@/common/utils/keyboardShortcut'

/** Format semantic key alternatives for the current platform.
 * @param keys - Semantic key alternatives.
 * @param compact - Use the existing abbreviated menu labels for non-letter keys.
 * @returns A label with the platform modifier on every primary-key alternative.
 */
export function shortcutLabel(keys: readonly ShortcutKey[], compact = true): string {
  const modifier =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const names: Readonly<Record<string, string>> = compact
    ? { Escape: 'Esc', Delete: 'Del', Backspace: '⌫' }
    : {}
  return keys
    .map(key =>
      [
        ...(key.primary ? [modifier] : []),
        ...(key.shift ? ['Shift'] : []),
        names[key.key] ?? (key.key.length === 1 ? key.key.toUpperCase() : key.key),
      ].join('+'),
    )
    .join(' / ')
}
