import { t } from '@/common/i18n'
import { modifierControlKeys, modifierNameKeys } from '@/common/i18n/editorMessages'
import type { ActiveModifier } from '@/common/types/recipe'
import { getModifierById } from './modifier.registry'
import { modifierValueText, type ModifierValueKind } from './modifierValueText'

/** Resolve a modifier's configured values, including schema defaults, for inspection.
 * @param instance - One configured instance; repeated instances remain separate.
 * @returns Localized name and labelled configuration values in schema order.
 */
export function modifierPresentation(instance: ActiveModifier) {
  const definition = getModifierById(instance.definition_id)
  const nameKey = modifierNameKeys[instance.definition_id]
  const name = nameKey ? t(nameKey) : (definition?.name ?? instance.definition_id)
  const controls = definition?.ui_schema ?? []
  const keys = [
    ...controls.map(control => control.key),
    ...Object.keys(instance.uiState).filter(key => !controls.some(control => control.key === key)),
  ]
  const settings = keys.map(key => {
    const control = controls.find(control => control.key === key)
    const labelKey = modifierControlKeys[`${instance.definition_id}.${key}`]
    const label = labelKey
      ? t(labelKey)
      : key.startsWith('boost:')
        ? `${t('editor.chanceBoost')} · ${key.slice(6)}`
        : (control?.label ?? key)
    const value = Object.hasOwn(instance.uiState, key)
      ? instance.uiState[key]
      : control?.defaultValue
    const kind: ModifierValueKind =
      control?.type === 'toggle'
        ? 'boolean'
        : control?.type === 'select'
          ? 'string'
          : control?.type === 'number' || control?.type === 'slider'
            ? 'number'
            : 'scalar'
    const text = value == null ? '—' : modifierValueText(value, kind).text
    return { key, label, value: text }
  })
  return { name, settings }
}
