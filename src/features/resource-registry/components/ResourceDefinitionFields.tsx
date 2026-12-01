import { Combobox } from '@/common/components/Combobox'
import { useTranslation } from '@/common/i18n'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import type { UnitExpression } from '@/common/types/units'
import { parseResourceId } from '@/common/utils/resourceId'
import { UnitExpressionEditor } from './UnitExpressionEditor'

/** Draft ID and selection callback for qualified resource suggestions. */
type ResourceIdFieldProps = {
  id?: string
  locked?: boolean
  suggestions?: string[]
  update: (patch: { id: string; category?: string }) => void
}

/** Edit a resource identifier, accepting either a draft ID or a qualified suggestion.
 * @param props - Current ID, suggestions and row update callback.
 * @returns The ID editor.
 */
export function ResourceIdField(props: ResourceIdFieldProps) {
  const { id, locked, suggestions, update } = props
  const { t } = useTranslation()
  return (
    <Combobox
      aria-label={t('editor.resourceId')}
      placeholder={t('editor.resourceId')}
      value={id ?? ''}
      disabled={locked}
      allowCustom
      options={(suggestions ?? []).map(value => ({ value, label: value }))}
      onChange={value => update({ id: value })}
      onSelect={value => update({ ...parseResourceId(value) })}
    />
  )
}

/** Draft category and available registry labels. */
type ResourceCategoryFieldProps = {
  category?: string
  locked?: boolean
  options?: { id: string; displayName: string }[]
  onChange: (category: string) => void
}

/** Edit the resource category using the localized registry labels.
 * @param props - Current category, registry options and change callback.
 * @returns The category selector.
 */
export function ResourceCategoryField(props: ResourceCategoryFieldProps) {
  const { category, locked, options, onChange } = props
  const { t } = useTranslation()
  return (
    <Combobox
      aria-label={t('editor.category')}
      value={category ?? ''}
      disabled={locked}
      options={(options ?? []).map(option => ({
        value: option.id,
        label: categoryDisplayName(option.id, option.displayName),
      }))}
      onChange={onChange}
    />
  )
}

/** Quantity and display expressions with their separate commit callbacks. */
type ResourceUnitFieldProps = {
  validCategory: boolean
  expression: UnitExpression
  amount?: number
  displayExpression?: UnitExpression
  onDisplayChange: (unit: UnitExpression) => void
  onChange: (unit: UnitExpression, amount: number) => void
}

/** Edit the resource's quantity and display units when its category is valid.
 * @param props - Unit values, category validity and row edit callbacks.
 * @returns The unit editor or category validation message.
 */
export function ResourceUnitField(props: ResourceUnitFieldProps) {
  const { validCategory, expression, amount, displayExpression, onDisplayChange, onChange } = props
  if (!validCategory) return <span role="alert">Category must not contain ':'</span>
  return (
    <UnitExpressionEditor
      expression={expression}
      amount={amount ?? 0}
      displayExpression={displayExpression}
      onDisplayChange={onDisplayChange}
      onChange={onChange}
    />
  )
}
