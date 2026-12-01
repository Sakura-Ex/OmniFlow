/** One key alternative; unspecified modifiers retain the existing permissive matching. */
export interface ShortcutKey {
  key: string
  primary?: boolean
  shift?: boolean
}

/** Match semantic keys without parsing their platform-specific display labels.
 * @param event - Current keyboard event.
 * @param keys - Alternative keys advertised by the command owner.
 * @returns Whether any alternative matches, including its explicit modifiers.
 */
export function matchesShortcut(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  keys: readonly ShortcutKey[],
): boolean {
  return keys.some(
    key =>
      (key.key.length === 1
        ? event.key.toLowerCase() === key.key.toLowerCase()
        : event.key === key.key) &&
      (!key.primary || event.ctrlKey || event.metaKey) &&
      (key.shift === undefined || event.shiftKey === key.shift),
  )
}
