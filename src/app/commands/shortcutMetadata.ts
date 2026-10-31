import type { UiTranslationKey } from '@/common/i18n'
import type { ShortcutKey } from '@/common/utils/keyboardShortcut'

/** Existing canvas shortcut identities shared by menus, help and keyboard dispatch.
 * Select's A/Escape entries retain legacy callbacks until the following Select migration.
 */
export const canvasShortcuts = {
  undo: { labelKey: 'action.undo', keys: [{ key: 'Z', primary: true, shift: false }] },
  redo: {
    labelKey: 'action.redo',
    keys: [
      { key: 'Z', primary: true, shift: true },
      { key: 'Y', primary: true },
    ],
  },
  copy: { labelKey: 'action.copy', keys: [{ key: 'C', primary: true }] },
  cut: { labelKey: 'action.cut', keys: [{ key: 'X', primary: true }] },
  paste: { labelKey: 'action.paste', keys: [{ key: 'V', primary: true }] },
  duplicate: { labelKey: 'action.duplicate', keys: [{ key: 'D', primary: true }] },
  selectAll: { labelKey: 'action.selectAll', keys: [{ key: 'A', primary: true }] },
  clearSelection: { labelKey: 'action.clearSelection', keys: [{ key: 'Escape' }] },
  delete: { labelKey: 'action.delete', keys: [{ key: 'Delete' }, { key: 'Backspace' }] },
} satisfies Record<string, { labelKey: UiTranslationKey; keys: readonly ShortcutKey[] }>

/** Shortcut identities owned by the application metadata. */
export type CanvasShortcutAction = keyof typeof canvasShortcuts
