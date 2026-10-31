import { t } from '@/common/i18n'

/** Sentinel shown transiently by an editable select when the stored value has no legal option. */
export const INVALID_MODIFIER_OPTION = '__invalid__'

/** Runtime value shape a modifier control expects at the presentation boundary. */
export type ModifierValueKind = 'boolean' | 'string' | 'number' | 'scalar'

/**
 * Describe a nonconforming value by runtime type without coercing it into content.
 * @param value - Raw persisted value that reached presentation.
 * @returns Localized type placeholder for the value's actual runtime shape.
 */
function placeholder(value: unknown): string {
  if (Array.isArray(value)) return t('editor.invalidValueArray')
  if (typeof value === 'boolean') return t('editor.invalidValueBoolean')
  if (typeof value === 'number') return t('editor.invalidValueNumber')
  if (typeof value === 'object') return t('editor.invalidValueObject')
  return t('editor.invalidValueUnknown')
}

/**
 * Render a persisted modifier value according to the shape its control expects.
 *
 * Missing values stay empty for the caller to label, legal values keep their existing
 * presentation, and values of another runtime type become a localized type placeholder.
 *
 * @param value - Raw persisted value, which may not match the current control declaration.
 * @param expected - Runtime shape declared by the owning control.
 * @returns Display text and whether the value needs an invalid-state affordance.
 */
export function modifierValueText(
  value: unknown,
  expected: ModifierValueKind,
): { text: string; invalid: boolean } {
  if (value === null || value === undefined) return { text: '', invalid: false }
  if (expected === 'boolean') {
    return typeof value === 'boolean'
      ? { text: t(value ? 'canvas.modifierEnabled' : 'canvas.modifierDisabled'), invalid: false }
      : { text: placeholder(value), invalid: true }
  }
  if (expected === 'string') {
    return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
      ? { text: String(value), invalid: false }
      : { text: placeholder(value), invalid: true }
  }
  if (expected === 'number') {
    if (typeof value === 'number' && Number.isFinite(value))
      return { text: String(value), invalid: false }
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))
      return { text: value, invalid: false }
    return { text: placeholder(value), invalid: true }
  }
  if (typeof value === 'string') return { text: value, invalid: false }
  if (typeof value === 'number' && Number.isFinite(value))
    return { text: String(value), invalid: false }
  if (typeof value === 'boolean')
    return { text: t(value ? 'canvas.modifierEnabled' : 'canvas.modifierDisabled'), invalid: false }
  return { text: placeholder(value), invalid: true }
}
