import type { GlobalResourceTableState } from '@/common/types/registry'
import { getCategory } from './resourceId'

/** Resolve the resource's default unit label from explicit registry inputs.
 * @param fullId - Resource identity; an unqualified identity uses the default category.
 * @param registry - Category units and per-resource overrides from the same snapshot.
 * @returns Resource override, category unit, or the unknown-unit marker.
 */
export function resolveResourceUnit(
  fullId: string,
  registry: Pick<GlobalResourceTableState, 'categories' | 'overrides'>,
): string {
  return (
    registry.overrides[fullId]?.unit_override ??
    registry.categories[getCategory(fullId)]?.base_unit ??
    '?'
  )
}
