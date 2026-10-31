import { buildResourceId, validateResourceRegistryIdentity } from '@/common/utils/resourceId'
import type { Resource } from '@/common/types/resource'
import type { GlobalResourceTableState } from '@/common/types/registry'
import { documentKey } from '@/common/utils/saveBaseline'

/** Resource declarations owned by a document or a reusable subgraph. */
export type ResourceRegistrySnapshot = Pick<
  GlobalResourceTableState,
  'categories' | 'overrides' | 'entries'
>

/** Retain declarations for the actual ports and occupied resources of a subgraph.
 * @param resources - Explicit and generated resource references.
 * @param registry - Source declarations.
 * @returns Independent declarations without unrelated source entries.
 */
export function selectResourceRegistry(
  resources: Pick<Resource, 'category' | 'id'>[],
  registry: ResourceRegistrySnapshot,
): ResourceRegistrySnapshot {
  validateResourceRegistryIdentity(registry)
  const resourceIds = new Set(
    resources.map(resource => buildResourceId(resource.category, resource.id)),
  )
  const categoryIds = new Set(resources.map(resource => resource.category))
  return structuredClone({
    categories: Object.fromEntries(
      Object.entries(registry.categories).filter(([id]) => categoryIds.has(id)),
    ),
    overrides: Object.fromEntries(
      Object.entries(registry.overrides).filter(([id]) => resourceIds.has(id)),
    ),
    entries: Object.fromEntries(
      Object.entries(registry.entries).filter(([id]) => resourceIds.has(id)),
    ),
  })
}

/** Merge dependency declarations before a document transaction; conflicting meanings must be resolved explicitly.
 * @param current - Receiving document declarations.
 * @param incoming - Required source declarations only.
 * @returns Independent merged declarations; neither input is modified on success or failure.
 */
export function mergeResourceRegistries(
  current: ResourceRegistrySnapshot,
  incoming: ResourceRegistrySnapshot,
): ResourceRegistrySnapshot {
  validateResourceRegistryIdentity(current)
  validateResourceRegistryIdentity(incoming)
  const merged = structuredClone({
    categories: current.categories,
    overrides: current.overrides,
    entries: current.entries,
  })
  for (const [id, category] of Object.entries(incoming.categories)) {
    const previous = merged.categories[id]
    if (previous && previous.base_unit !== category.base_unit)
      throw new Error(`资源类别 ${id} 的默认单位与当前文档不同。`)
    merged.categories[id] ??= structuredClone(category)
  }
  for (const [id, override] of Object.entries(incoming.overrides)) {
    const previous = merged.overrides[id]
    if (previous && documentKey(previous) !== documentKey(override))
      throw new Error(`资源 ${id} 的单位覆盖与当前文档不同。`)
    merged.overrides[id] ??= structuredClone(override)
  }
  for (const [id, entry] of Object.entries(incoming.entries)) {
    const previous = merged.entries[id]
    // Presentation belongs to the receiving document; an automatic identity-only
    // entry does not prevent filling a name supplied by the incoming dependency.
    merged.entries[id] = {
      ...entry,
      ...previous,
      ...(previous?.displayName
        ? { displayName: previous.displayName }
        : entry.displayName
          ? { displayName: entry.displayName }
          : {}),
    }
  }
  return merged
}
