import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { t } from '@/common/i18n'
import type { ResourceCategoryDef } from '@/common/types/registry'
import { assertResourceCategory } from '@/common/utils/resourceId'
import { RESOURCE_COLOR_PALETTE } from '@/common/utils/resourcePalette'
import { generateId } from '@/common/utils/id'
import type { ResourceRegistrySnapshot } from '../resourceDependencies'

/**
 * Pick the first unused colour from the palette.
 * @param used - Set of already-used colour strings.
 * @returns An unused colour, or a reused palette colour when all are assigned.
 */
function unusedColor(used: Set<string>): string {
  for (const c of RESOURCE_COLOR_PALETTE) {
    if (!used.has(c)) return c
  }
  return (
    RESOURCE_COLOR_PALETTE[used.size % RESOURCE_COLOR_PALETTE.length] ?? RESOURCE_COLOR_PALETTE[0]
  )
}

/** Manage category edits against the panel's shared registry draft.
 * @param categories - Current definitions in the pending registry snapshot.
 * @param setDraft - Update that snapshot without replacing edits to other tabs.
 * @param setError - Report invalid or duplicate category names in the panel.
 * @returns Category controls and the pending identifier state used by Apply and Reset.
 */
export function useRegistryCategories(
  categories: ResourceRegistrySnapshot['categories'],
  setDraft: Dispatch<SetStateAction<ResourceRegistrySnapshot>>,
  setError: (message: string) => void,
) {
  const [newCatIds, setNewCatIds] = useState<Record<string, string>>({})
  const categoryEntries = useMemo(() => Object.entries(categories), [categories])
  const usedColors = useMemo(
    () => new Set(categoryEntries.map(([, d]) => d.themeColor)),
    [categoryEntries],
  )

  /**
   * Merge field edits into the draft category with the supplied identity.
   * @param id - Category key in the draft.
   * @param patch - Fields to replace.
   */
  const updateCatDraft = (id: string, patch: Partial<ResourceCategoryDef>) => {
    setDraft(prev => {
      const current = prev.categories[id]
      if (!current) return prev
      return { ...prev, categories: { ...prev.categories, [id]: { ...current, ...patch } } }
    })
  }

  /**
   * Remove a category from the draft registry.
   * @param id - Category key to remove.
   */
  const removeCatDraft = (id: string) => {
    setDraft(prev => {
      const next = { ...prev.categories }
      Reflect.deleteProperty(next, id)
      return { ...prev, categories: next }
    })
    setNewCatIds(prev => {
      const next = { ...prev }
      Reflect.deleteProperty(next, id)
      return next
    })
  }

  /**
   * Insert a category under its own ID in the registry draft.
   * @param def - Complete category definition.
   */
  const addCatDraft = (def: ResourceCategoryDef) => {
    setDraft(prev => ({
      ...prev,
      categories: { ...prev.categories, [def.id]: def },
    }))
  }

  /** Create an unsaved category with a temporary ID and unused color. */
  const handleAddCategory = () => {
    const key = `__new_${generateId()}`
    addCatDraft({
      id: key,
      displayName: '',
      base_unit: '',
      themeColor: unusedColor(usedColors),
      preferred_time_base: 'rate_per_sec',
    })
  }

  /**
   * Validate a new category ID and rekey its draft definition.
   * @param tempKey - Temporary key of the category being edited.
   */
  const commitCategoryId = (tempKey: string) => {
    const newId = newCatIds[tempKey]?.trim()
    if (!newId || newId === tempKey) return
    try {
      assertResourceCategory(newId)
    } catch (error) {
      setError(String(error))
      return
    }
    if (Object.hasOwn(categories, newId)) {
      setError(t('editor.categoryExists'))
      return
    }
    setError('')
    const def = categories[tempKey]
    if (!def) return
    removeCatDraft(tempKey)
    addCatDraft({ ...def, id: newId })
  }

  return {
    hasPendingIds: Object.keys(newCatIds).length > 0,
    resetIds: () => setNewCatIds({}),
    fields: {
      categoryEntries,
      newCatIds,
      onIdChange: (id: string, text: string) =>
        setNewCatIds(previous => ({ ...previous, [id]: text })),
      onCommitId: commitCategoryId,
      onUpdate: updateCatDraft,
      onRemove: removeCatDraft,
      onAdd: handleAddCategory,
    },
  }
}
