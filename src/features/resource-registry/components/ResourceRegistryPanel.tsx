import { assertResourceCategory, buildResourceId } from '@/common/utils/resourceId'
import { useTranslation } from '@/common/i18n'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { useDraftState } from '@/common/components/DraftStateContext'
import { documentKey } from '@/common/utils/saveBaseline'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { Icon } from '@/common/components/Icon'
import { classNames } from '@/common/components/classNames'
import { RESOURCE_COLOR_PALETTE } from '@/common/utils/resourcePalette'
import { Combobox } from '@/common/components/Combobox'
import { useState, useMemo } from 'react'
import type { ValueOf } from '@/common/types/common'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import type { ResourceCategoryDef, UnitOverride, ResourceEntry } from '@/common/types/registry'
import type { TimeBase } from '@/common/types/resource'
import { parseResourceId } from '@/common/utils/resourceId'
import { generateId } from '@/common/utils/id'
import modalStyles from '@/common/components/Modal.module.css'
import styles from './ResourceRegistryPanel.module.css'

const tabClass = styles['resource-registry__tab']
const activeTabClass = styles['resource-registry__tab--active']
const tableClass = styles['resource-registry__table']
const tableRowClass = styles['resource-registry__table-row']
const tableHeaderClass = classNames(tableRowClass, styles['resource-registry__table-row--header'])
const buttonClass = styles['resource-registry__btn']
const primaryButtonClass = classNames(buttonClass, styles['resource-registry__btn--primary'])
const dangerButtonClass = classNames(buttonClass, styles['resource-registry__btn--danger'])

/** Props for the `ResourceRegistryPanel` component. */
type ResourceRegistryPanelProps = {
  onClose: () => void
  embedded?: boolean
}

/** Available tabs in the resource registry panel. */
const ResourceRegistryTab = {
  Categories: 'categories',
  Overrides: 'overrides',
  Entries: 'entries',
} as const satisfies Record<string, string>

/**
 *
 */
type ResourceRegistryTab = ValueOf<typeof ResourceRegistryTab>

/**
 * Pick the first unused colour from the palette.
 * @param used - Set of already-used colour strings.
 * @returns An unused colour, or a reused palette colour when all are assigned.
 */
function unusedColor(used: Set<string>): string {
  for (const c of RESOURCE_COLOR_PALETTE) {
    if (!used.has(c)) return c
  }
  return RESOURCE_COLOR_PALETTE[used.size % RESOURCE_COLOR_PALETTE.length]
}

/** Draft override entry used within the registry editor before committing changes. */
type DraftOverride = UnitOverride & { _category?: string; _asset?: string }

/** Complete draft state for the resource registry editor. */
type DraftState = {
  categories: Record<string, ResourceCategoryDef>
  overrides: Record<string, DraftOverride>
  entries: Record<string, ResourceEntry>
}

/**
 * Full-screen modal panel for managing the global resource registry.
 * Provides three tabs:
 *  - **Categories** – define resource categories (id, display name, base unit, time base, color).
 *  - **Overrides** – override the unit for specific `category:asset` pairs.
 *  - **Entries** – view and annotate every resource that has appeared in the project.
 *
 * Changes are staged in a local draft and committed to the global store when the user
 * clicks "Apply" or "Confirm".
 *
 * @param props - Component props.
 * @param props.onClose – Callback fired when the panel is dismissed.
 * @param props.embedded - Reuse the staged editor inside the full settings page.
 * @returns Rendered JSX element for the resource registry panel.
 */
export function ResourceRegistryPanel({ onClose, embedded }: ResourceRegistryPanelProps) {
  const commitEdit = useDocumentEdit()
  const { t } = useTranslation()
  const categories = useGlobalResourceTable(state => state.categories)
  const overrides = useGlobalResourceTable(state => state.overrides)
  const entries = useGlobalResourceTable(state => state.entries)
  const apply = useGlobalResourceTable(state => state.apply)
  const [error, setError] = useState('')

  const [tab, setTab] = useState<ResourceRegistryTab>('categories')

  const [draft, setDraft] = useState<DraftState>(
    () => JSON.parse(JSON.stringify({ categories, overrides, entries })) as DraftState,
  )

  const [newCatIds, setNewCatIds] = useState<Record<string, string>>({})
  const [ovEdits, setOvEdits] = useState<Record<string, { cat: string; asset: string }>>({})
  useDraftState(
    documentKey(draft) !== documentKey({ categories, overrides, entries }) ||
      Object.keys(newCatIds).length > 0 ||
      Object.keys(ovEdits).length > 0,
  )

  const categoryEntries = useMemo(() => Object.entries(draft.categories), [draft.categories])
  const overrideEntries = useMemo(() => Object.entries(draft.overrides), [draft.overrides])
  const entryList = useMemo(() => Object.entries(draft.entries), [draft.entries])
  const categoryIds = useMemo(() => Object.keys(draft.categories), [draft.categories])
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
    setDraft(prev => ({
      ...prev,
      categories: { ...prev.categories, [id]: { ...prev.categories[id], ...patch } },
    }))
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
    if (Object.hasOwn(draft.categories, newId)) {
      setError(t('editor.categoryExists'))
      return
    }
    setError('')
    const def = draft.categories[tempKey]
    if (!def) return
    removeCatDraft(tempKey)
    addCatDraft({ ...def, id: newId })
    setNewCatIds(prev => {
      const next = { ...prev }
      Reflect.deleteProperty(next, tempKey)
      return next
    })
  }

  /**
   * Merge field edits into a draft resource override.
   * @param key - Override key in the draft.
   * @param patch - Fields to replace.
   */
  const updateOvDraft = (key: string, patch: Partial<DraftOverride>) => {
    setDraft(prev => ({
      ...prev,
      overrides: { ...prev.overrides, [key]: { ...prev.overrides[key], ...patch } },
    }))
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
  }

  /**
   * Store an override definition under a draft key.
   * @param key - Temporary or complete resource key.
   * @param def - Initial override fields.
   */
  const addOvDraft = (key: string, def: DraftOverride) => {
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
    if (newKey === tempKey) return
    if (Object.hasOwn(draft.overrides, newKey)) {
      setError(t('editor.overrideExists'))
      return
    }
    setError('')
    const def = draft.overrides[tempKey]
    if (!def) return
    removeOvDraft(tempKey)
    addOvDraft(newKey, { ...def })
    setOvEdits(prev => {
      const next = { ...prev }
      Reflect.deleteProperty(next, tempKey)
      return next
    })
  }

  /**
   * Apply field edits while retaining an entry's resource identity.
   * @param fullId - Full resource ID of the entry.
   * @param patch - Fields to replace.
   */
  const updateEntryDraft = (fullId: string, patch: Partial<ResourceEntry>) => {
    setDraft(prev => ({
      ...prev,
      entries: { ...prev.entries, [fullId]: { ...prev.entries[fullId], ...patch, fullId } },
    }))
  }

  /**
   * Delete a used resource entry from the registry draft.
   * @param fullId - Full resource ID of the entry.
   */
  const removeEntryDraft = (fullId: string) => {
    setDraft(prev => {
      const next = { ...prev.entries }
      Reflect.deleteProperty(next, fullId)
      return { ...prev, entries: next }
    })
  }

  /**
   * Commit registry edits as one history entry and reload the validated draft.
   * @returns Whether the registry accepted the draft.
   */
  const handleApply = () => {
    try {
      commitEdit(() => apply(draft))
      const { categories, overrides, entries } = useGlobalResourceTable.getState()
      setDraft(structuredClone({ categories, overrides, entries }))
      setNewCatIds({})
      setOvEdits({})
      setError('')
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    }
  }

  /** Accept valid registry edits and close the standalone editor. */
  const handleConfirm = () => {
    if (handleApply() && !embedded) onClose()
  }

  /** Restore the saved registry in embedded mode or close the standalone editor. */
  const handleCancel = () => {
    if (embedded) {
      const { categories, overrides, entries } = useGlobalResourceTable.getState()
      setDraft(structuredClone({ categories, overrides, entries }))
      setNewCatIds({})
      setOvEdits({})
      setError('')
    } else onClose()
  }

  return (
    <div className={embedded ? styles.embeddedHost : modalStyles.overlay} role="presentation">
      <div
        className={classNames(
          embedded ? styles.embedded : modalStyles.panel,
          styles['resource-registry__modal'],
        )}
        role={embedded ? undefined : 'dialog'}
        aria-modal={embedded ? undefined : true}
      >
        {error && <p role="alert">{translateDiagnostic(error)}</p>}
        {!embedded && (
          <header className={modalStyles.header}>
            <div>
              <p className={modalStyles.eyebrow}>{t('editor.globalSettings')}</p>
              <h3 className={styles['resource-registry__title']}>{t('editor.registry')}</h3>
            </div>
          </header>
        )}

        <div className={styles['resource-registry__tabs']}>
          <button
            className={classNames(tabClass, tab === 'categories' && activeTabClass)}
            onClick={() => setTab('categories')}
          >
            {t('editor.categories')}
          </button>
          <button
            className={classNames(tabClass, tab === 'overrides' && activeTabClass)}
            onClick={() => setTab('overrides')}
          >
            {t('editor.overrides')}
          </button>
          <button
            className={classNames(tabClass, tab === 'entries' && activeTabClass)}
            onClick={() => setTab('entries')}
          >
            {t('editor.usedResources')}
          </button>
        </div>

        <div className={styles['resource-registry__body']}>
          {tab === 'categories' && (
            <>
              <p className={styles['resource-registry__hint']}>{t('editor.categoryHint')}</p>

              <div className={styles['resource-registry__list-section']}>
                <div className={classNames(tableClass, styles['resource-registry__table--cats'])}>
                  <div className={tableHeaderClass}>
                    <span>{t('editor.categoryId')}</span>
                    <span>{t('editor.displayName')}</span>
                    <span>{t('editor.defaultUnit')}</span>
                    <span>{t('editor.preferredBasis')}</span>
                    <span>{t('editor.color')}</span>
                    <span></span>
                  </div>
                  {categoryEntries.map(([id, def]) => {
                    const isNew = id.startsWith('__new_')
                    const draftId = newCatIds[id] ?? ''
                    return (
                      <div className={tableRowClass} key={id}>
                        {isNew ? (
                          <input
                            type="text"
                            placeholder="ID"
                            value={draftId}
                            onChange={e =>
                              setNewCatIds(prev => ({ ...prev, [id]: e.target.value }))
                            }
                            onBlur={() => commitCategoryId(id)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') commitCategoryId(id)
                            }}
                            className={styles['resource-registry__mono']}
                          />
                        ) : (
                          <span className={styles['resource-registry__mono']}>{id}</span>
                        )}
                        <input
                          type="text"
                          value={def.displayName}
                          onChange={e => updateCatDraft(id, { displayName: e.target.value })}
                        />
                        <input
                          type="text"
                          value={def.base_unit}
                          onChange={e => updateCatDraft(id, { base_unit: e.target.value })}
                          className={styles['resource-registry__mono']}
                        />
                        <Combobox
                          aria-label={t('editor.preferredMeasure')}
                          value={def.preferred_time_base}
                          onChange={value =>
                            updateCatDraft(id, { preferred_time_base: value as TimeBase })
                          }
                          options={[
                            { value: 'rate_per_sec', label: t('editor.perSecond') },
                            { value: 'rate_per_tick', label: t('editor.perTick') },
                            { value: 'per_cycle', label: t('editor.perCycle') },
                          ]}
                        />
                        <input
                          type="color"
                          value={def.themeColor}
                          onChange={e => updateCatDraft(id, { themeColor: e.target.value })}
                          className={styles['resource-registry__color-input']}
                        />
                        <button className={dangerButtonClass} onClick={() => removeCatDraft(id)}>
                          {t('editor.delete')}
                        </button>
                      </div>
                    )
                  })}

                  <button
                    className={primaryButtonClass}
                    onClick={handleAddCategory}
                    style={{ justifySelf: 'start' }}
                  >
                    <Icon name="plus" size={14} /> {t('editor.addCategory')}
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'overrides' && (
            <>
              <p className={styles['resource-registry__hint']}>{t('editor.overrideHint')}</p>

              <div className={styles['resource-registry__list-section']}>
                <div
                  className={classNames(tableClass, styles['resource-registry__table--overrides'])}
                >
                  <div className={tableHeaderClass}>
                    <span>{t('editor.category')}</span>
                    <span>{t('editor.assetId')}</span>
                    <span>{t('editor.overrideUnit')}</span>
                    <span></span>
                  </div>
                  {overrideEntries.map(([fullId, ov]) => {
                    const parsed = parseResourceId(fullId)
                    const cat = parsed.category
                    const asset = parsed.id
                    const edit = ovEdits[fullId]
                    const displayCat = edit?.cat ?? cat
                    const displayAsset = edit?.asset ?? asset

                    /**
                     * Update the pending override category while preserving the current asset text.
                     * @param v - Category text entered by the user.
                     */
                    const setEditCat = (v: string) => {
                      setOvEdits(prev => ({ ...prev, [fullId]: { cat: v, asset: displayAsset } }))
                    }
                    /**
                     * Update the pending override asset while preserving the current category text.
                     * @param v - Asset text entered by the user.
                     */
                    const setEditAsset = (v: string) => {
                      setOvEdits(prev => ({ ...prev, [fullId]: { cat: displayCat, asset: v } }))
                    }

                    return (
                      <div className={tableRowClass} key={fullId}>
                        <Combobox
                          value={displayCat}
                          onChange={setEditCat}
                          onBlur={() => commitOverrideKey(fullId)}
                          aria-label={t('editor.overrideCategory')}
                          options={[
                            { value: '', label: '—' },
                            ...categoryIds.map(cid => ({ value: cid, label: cid })),
                          ]}
                        />
                        <input
                          type="text"
                          placeholder={t('editor.assetId')}
                          value={displayAsset}
                          onChange={e => setEditAsset(e.target.value)}
                          onBlur={() => commitOverrideKey(fullId)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') commitOverrideKey(fullId)
                          }}
                          className={styles['resource-registry__mono']}
                        />
                        <input
                          type="text"
                          placeholder={t('editor.noOverride')}
                          value={ov.unit_override ?? ''}
                          onChange={e =>
                            updateOvDraft(fullId, { unit_override: e.target.value || undefined })
                          }
                          className={styles['resource-registry__mono']}
                        />
                        <button className={dangerButtonClass} onClick={() => removeOvDraft(fullId)}>
                          {t('editor.delete')}
                        </button>
                      </div>
                    )
                  })}

                  <button
                    className={primaryButtonClass}
                    onClick={handleAddOverride}
                    style={{ justifySelf: 'start' }}
                  >
                    <Icon name="plus" size={14} /> {t('editor.addOverride')}
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'entries' && (
            <>
              <p className={styles['resource-registry__hint']}>{t('editor.entriesHint')}</p>

              <div className={styles['resource-registry__list-section']}>
                <h4>{t('editor.entryCount', { count: entryList.length })}</h4>

                <div className={tableClass}>
                  <div className={tableHeaderClass}>
                    <span>{t('editor.identifier')}</span>
                    <span>{t('editor.alias')}</span>
                    <span>{t('editor.category')}</span>
                    <span>{t('editor.actions')}</span>
                  </div>
                  {entryList.map(([fullId, def]) => {
                    const parsed = parseResourceId(fullId)
                    const catId = parsed.category
                    const catDef = categories[catId]

                    return (
                      <div className={tableRowClass} key={fullId}>
                        <span className={styles['resource-registry__mono']}>{fullId}</span>
                        <input
                          type="text"
                          placeholder={t('editor.noAlias')}
                          value={def.displayName ?? ''}
                          onChange={e =>
                            updateEntryDraft(fullId, { displayName: e.target.value || undefined })
                          }
                        />
                        <span style={{ fontSize: 12, opacity: 0.7 }}>
                          {categoryDisplayName(catId, catDef?.displayName ?? catId)}
                          {catDef ? ` (${catDef.base_unit})` : ''}
                        </span>
                        <button
                          className={dangerButtonClass}
                          onClick={() => removeEntryDraft(fullId)}
                        >
                          {t('editor.delete')}
                        </button>
                      </div>
                    )
                  })}
                  {entryList.length === 0 && (
                    <p style={{ padding: 12, fontSize: 12, opacity: 0.5 }}>
                      {t('editor.registryEmpty')}
                    </p>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <footer className={styles['resource-registry__footer']}>
          <button className={buttonClass} onClick={handleCancel}>
            {t(embedded ? 'settings.reset' : 'editor.cancel')}
          </button>
          <button className={buttonClass} onClick={handleApply}>
            {t('editor.apply')}
          </button>
          {!embedded && (
            <button className={primaryButtonClass} onClick={handleConfirm}>
              {t('editor.confirm')}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}
