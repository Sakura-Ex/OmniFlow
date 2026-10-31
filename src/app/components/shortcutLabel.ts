/** Format modifier-based shortcut alternatives for the current platform.
 * @param keys - Keys without the platform modifier; redo uses `Shift+Z / Y`.
 * @returns A label with a modifier on every alternative.
 */
export function shortcutLabel(keys: string): string {
  const modifier =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  return keys
    .split(' / ')
    .map(key => `${modifier}+${key}`)
    .join(' / ')
}
