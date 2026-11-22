import { UnitSystem } from '@/common/units/UnitSystem'
import { legacyUnit } from '@/common/units/defaults'
import { useSettingsStore } from '@/features/settings/settings.store'
import { create } from 'zustand'
import { resolveResourceUnit } from '@/common/utils/resourceUnit'
import type {
  ResourceCategoryDef,
  ResourceEntry,
  ResolvedResourceProps,
  UnitOverride,
  GlobalResourceTableState,
} from '@/common/types/registry'
import { DEFAULT_RESOURCE_CATEGORIES, DEFAULT_OVERRIDES } from './registry.defaults'
import {
  DEFAULT_RESOURCE_CATEGORY,
  assertFullResourceId,
  validateResourceRegistryIdentity,
} from '@/common/utils/resourceId'

/**
 * Register a base unit for a legacy label if its ID is missing.
 * @param label - Legacy unit label from the resource catalog.
 */
const registerLabel = (label: string) => {
  const state = useSettingsStore.getState()
  const id = legacyUnit(label)[0].baseUnitId
  if (!state.units.definitions.some(d => d.id === id))
    state.setEnvironment({
      ...state.units,
      definitions: [...state.units.definitions, { id, symbol: label }],
    })
}

const cache = new Map<string, ResolvedResourceProps>()

const initialCategories: Record<string, ResourceCategoryDef> = {}
DEFAULT_RESOURCE_CATEGORIES.forEach(cat => {
  initialCategories[cat.id] = cat
})

const initialOverrides: Record<string, UnitOverride> = { ...DEFAULT_OVERRIDES }

const initialEntries: Record<string, ResourceEntry> = {}

/**
 * Zustand store that manages the global resource table, including resource
 * categories, per-resource unit overrides, and tracked resource entries.
 */
export const useGlobalResourceTable = create<GlobalResourceTableState>((set, get) => ({
  /**
   * Validate the edited registry and register any required base units before installing it.
   * @param snapshot - Registry draft to commit.
   */
  apply: snapshot => {
    const next = structuredClone(snapshot)
    validateResourceRegistryIdentity(next)
    const settings = useSettingsStore.getState()
    const definitions = [...settings.units.definitions]
    const labels = [
      ...Object.values(next.categories).map(c => c.base_unit),
      ...Object.values(next.overrides)
        .map(o => o.unit_override)
        .filter((v): v is string => v !== undefined),
    ]
    for (const label of labels) {
      const id = legacyUnit(label)[0].baseUnitId
      if (!definitions.some(d => d.id === id)) definitions.push({ id, symbol: label })
    }
    const environment = new UnitSystem({ ...settings.units, definitions }).snapshot
    settings.setEnvironment(environment)
    cache.clear()
    set(next)
  },
  /**
   * Install a validated registry snapshot and clear cached lookups.
   * @param snapshot - Saved registry state to restore.
   */
  restore: snapshot => {
    validateResourceRegistryIdentity(snapshot)
    cache.clear()
    set(snapshot)
  },
  categories: initialCategories,
  overrides: initialOverrides,
  entries: initialEntries,

  /**
   * Add a new resource category definition.
   * @param def - The category definition to add.
   */
  addCategory: def => {
    validateResourceRegistryIdentity({ categories: { [def.id]: def }, overrides: {}, entries: {} })
    registerLabel(def.base_unit)
    set(state => {
      const next = { ...state.categories, [def.id]: def }
      cache.clear()
      return { categories: next }
    })
  },

  /**
   * Partially update an existing resource category.
   * @param id - The category ID.
   * @param patch - The partial category definition to merge.
   */
  updateCategory: (id, patch) => {
    const existing = get().categories[id]
    if (!existing) throw new Error(`Unknown category identity: ${id}`)
    const category = { ...existing, ...patch }
    validateResourceRegistryIdentity({ categories: { [id]: category }, overrides: {}, entries: {} })
    if (patch.base_unit) registerLabel(patch.base_unit)
    set(state => {
      const next = { ...state.categories, [id]: category }
      cache.clear()
      return { categories: next }
    })
  },

  /** Remove a resource category by its ID.
   * @param id - The category ID to remove.
   * @returns The updated state.
   */
  removeCategory: id =>
    set(state => {
      const next = { ...state.categories }
      Reflect.deleteProperty(next, id)
      cache.clear()
      return { categories: next }
    }),

  /**
   * Set a unit override for a fully qualified resource ID.
   * @param fullId - The fully qualified resource ID.
   * @param def - The override definition.
   */
  setOverride: (fullId, def) => {
    assertFullResourceId(fullId)
    if (def.unit_override) registerLabel(def.unit_override)
    set(state => {
      const next = { ...state.overrides, [fullId]: def }
      cache.clear()
      return { overrides: next }
    })
  },

  /**
   * Remove a unit override for a fully qualified resource ID.
   * @param fullId - The fully qualified resource ID to remove.
   * @returns The updated state.
   */
  removeOverride: fullId =>
    set(state => {
      const next = { ...state.overrides }
      Reflect.deleteProperty(next, fullId)
      cache.clear()
      return { overrides: next }
    }),

  /**
   * Ensure a resource entry exists in the table (creates it if missing).
   * @param fullId - The fully qualified resource ID to ensure.
   * @returns The updated state.
   */
  ensureEntry: fullId =>
    set(state => {
      assertFullResourceId(fullId)
      if (state.entries[fullId]) return state
      const next = { ...state.entries, [fullId]: { fullId } }
      cache.clear()
      return { entries: next }
    }),

  /**
   * Set or update a resource entry's metadata.
   * @param fullId - The fully qualified resource ID.
   * @param patch - The partial entry data to merge.
   * @returns The updated state.
   */
  setEntry: (fullId, patch) =>
    set(state => {
      assertFullResourceId(fullId)
      if (patch.fullId !== undefined && patch.fullId !== fullId)
        throw new Error(`Resource entry identity mismatch: ${fullId}`)
      const next = { ...state.entries, [fullId]: { ...state.entries[fullId], ...patch, fullId } }
      cache.clear()
      return { entries: next }
    }),

  /**
   * Remove a resource entry from the table.
   * @param fullId - The fully qualified resource ID to remove.
   * @returns The updated state.
   */
  removeEntry: fullId =>
    set(state => {
      const next = { ...state.entries }
      Reflect.deleteProperty(next, fullId)
      cache.clear()
      return { entries: next }
    }),

  /**
   * Resolve the display properties (unit, colour, display name, etc.) for a
   * fully qualified resource ID. Results are cached in an LRU-like map.
   * @param fullId - The fully qualified resource ID.
   * @returns The resolved resource properties.
   */
  resolve: fullId => {
    const cached = cache.get(fullId)
    if (cached) return cached

    const colonIndex = fullId.indexOf(':')
    const categoryId = colonIndex === -1 ? DEFAULT_RESOURCE_CATEGORY : fullId.slice(0, colonIndex)

    const state = get()
    const category = state.categories[categoryId]
    const entry = state.entries[fullId]

    const result: ResolvedResourceProps = {
      unit: resolveResourceUnit(fullId, state),
      themeColor: category?.themeColor ?? 'gray',
      displayName: entry?.displayName ?? fullId,
      preferred_time_base: category?.preferred_time_base ?? 'rate_per_sec',
      is_unknown: !category,
    }

    cache.set(fullId, result)
    return result
  },
}))

/**
 * Convenience function to resolve resource display properties without
 * subscribing to the store. Calls `resolve` on the current store state.
 * @param fullId - Fully qualified resource ID (e.g. `item:iron_ingot`).
 * @returns The resolved resource properties.
 */
export function resolveResourceProps(fullId: string): ResolvedResourceProps {
  return useGlobalResourceTable.getState().resolve(fullId)
}
