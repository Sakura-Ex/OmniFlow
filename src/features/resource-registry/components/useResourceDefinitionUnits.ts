import type { UnitExpression } from '@/common/types/units'
import { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit, legacyUnit } from '@/common/units/defaults'
import { buildResourceId, isResourceCategory } from '@/common/utils/resourceId'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '../registry.store'
import { formatPreviewRate } from '../registry.units'

/** Resource identity and optional unit overrides from the editing draft. */
type ResourceUnitDraft = {
  category?: string
  id?: string
  unit?: UnitExpression
  displayUnit?: UnitExpression
}

/** Resolve draft resource units for editing and rate preview.
 * @param item - Draft identity and preferred unit expressions.
 * @param previewRate - Canonical rate to display in the configured unit.
 * @returns Category validity, input expression and display rate text.
 */
export function useResourceDefinitionUnits(item: ResourceUnitDraft, previewRate?: number) {
  const categoryDefinitions = useGlobalResourceTable(state => state.categories)
  const unitOverrides = useGlobalResourceTable(state => state.overrides)
  const environment = useSettingsStore(state => state.units)
  // Draft category text stays editable. Only valid identities resolve registry units.
  const category = item.category ?? 'item'
  const id = item.id ?? ''
  const validCategory = isResourceCategory(category)
  const declaredLabel = validCategory
    ? (unitOverrides[buildResourceId(category, id)]?.unit_override ??
      categoryDefinitions[category]?.base_unit)
    : undefined
  const expression =
    item.unit ??
    (declaredLabel
      ? legacyUnit(declaredLabel)
      : validCategory
        ? defaultResourceUnit(category, id)
        : [])
  const rateText = formatPreviewRate(
    previewRate,
    item.displayUnit ?? expression,
    UnitSystem.from(environment),
  )
  return { validCategory, expression, rateText }
}
