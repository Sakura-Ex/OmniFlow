import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { t } from '@/common/i18n'
import type { UnitOverride } from '@/common/types/registry'
import { assertResourceCategory, buildResourceId } from '@/common/utils/resourceId'
import { generateId } from '@/common/utils/id'
import type { ResourceRegistrySnapshot } from '../resourceDependencies'
import type { OverrideKeyDraft } from './RegistryOverrides'

/** Manage override edits against the panel's shared registry draft.
 * @param draft - Current registry snapshot, including the categories offered to the editor.
 * @param setDraft - Update the pending snapshot while retaining other tabs' edits.
 * @param setError - Report invalid or duplicate resource keys in the panel.
 * @returns Override controls and the pending keys used by Apply and Reset.
 */
export function useRegistryOverrides(
  draft: ResourceRegistrySnapshot,
  setDraft: Dispatch<SetStateAction<ResourceRegistrySnapshot>>,
  setError: (message: string) => void,
) {
  const [ovEdits, setOvEdits] = useState<Record<string, OverrideKeyDraft>>({})
  const overrideEntries = useMemo(() => Object.entries(draft.overrides), [draft.overrides])
  const categoryIds = useMemo(() => Object.keys(draft.categories), [draft.categories])
  /**
   * Merge field edits into a draft resource override.
   * @param key - Override key in the draft.
   * @param patch - Fields to replace.
   */
  const updateOvDraft = (key: string, patch: Partial<UnitOverride>) => {
    setDraft(prev => ({
      ...prev,
      overrides: { ...prev.overrides, [key]: { ...prev.overrides[key], ...patch } },
    }))
  }

  /** Discard the identifier text for one row, preserving edits to other rows.
   * @param key - Override whose pending identifier has been resolved.
   */
  const discardKeyEdit = (key: string) => {
    setOvEdits(prev => {
      const next = { ...prev }
      Reflect.deleteProperty(next, key)
      return next
    })
  }

  /**
   * Delete a resource override from the draft registry.
   * @param key - Override key to remove.
   */
  const removeOvDraft = (key: string) => {
    setDraft(prev => {
      const next = { ...prev.overrides }
      Reflect.deleteProperty(next, key)
      return { ...prev, overrides: next }
    })
    discardKeyEdit(key)
  }

  /**
   * Store an override definition under a draft key.
   * @param key - Temporary or complete resource key.
   * @param def - Initial override fields.
   */
  const addOvDraft = (key: string, def: UnitOverride) => {
    setDraft(prev => ({
      ...prev,
      overrides: { ...prev.overrides, [key]: def },
    }))
  }

  /** Start a blank override with a temporary key while the user enters its resource identity. */
  const handleAddOverride = () => {
    const key = `__new_ov_${generateId()}`
    addOvDraft(key, {})
  }

  /**
   * Validate and combine the edited category and asset IDs into the draft override's resource key.
   * @param tempKey - Current draft key to replace.
   */
  const commitOverrideKey = (tempKey: string) => {
    const edit = ovEdits[tempKey]
    if (!edit || !edit.cat.trim() || !edit.asset.trim()) return
    try {
      assertResourceCategory(edit.cat.trim())
    } catch (error) {
      setError(String(error))
      return
    }
    const newKey = buildResourceId(edit.cat.trim(), edit.asset.trim())
    if (newKey === tempKey) {
      discardKeyEdit(tempKey)
      setError('')
      return
    }
    if (Object.hasOwn(draft.overrides, newKey)) {
      setError(t('editor.overrideExists'))
      return
    }
    setError('')
    const def = draft.overrides[tempKey]
    if (!def) return
    removeOvDraft(tempKey)
    addOvDraft(newKey, { ...def })
  }

  return {
    hasPendingKeys: Object.keys(ovEdits).length > 0,
    resetKeys: () => setOvEdits({}),
    fields: {
      overrideEntries,
      categoryIds,
      keyDrafts: ovEdits,
      onKeyChange: (id: string, edit: OverrideKeyDraft) =>
        setOvEdits(previous => ({ ...previous, [id]: edit })),
      onCommitKey: commitOverrideKey,
      onUpdate: updateOvDraft,
      onRemove: removeOvDraft,
      onAdd: handleAddOverride,
    },
  }
}
