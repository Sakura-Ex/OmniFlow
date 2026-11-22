import { assertResourceCategory, buildResourceId } from '@/common/utils/resourceId'
import { useTranslation } from '@/common/i18n'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { useDraftState } from '@/common/components/DraftStateContext'
import { documentKey } from '@/common/utils/saveBaseline'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { classNames } from '@/common/components/classNames'
import { useState, useMemo } from 'react'
import type { ValueOf } from '@/common/types/common'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import type { UnitOverride } from '@/common/types/registry'
import type { ResourceRegistrySnapshot } from '../resourceDependencies'
import { useRegistryCategories } from './useRegistryCategories'
import { generateId } from '@/common/utils/id'
import modalStyles from '@/common/components/Modal.module.css'
import { RegistryCategories } from './RegistryCategories'
import { RegistryEntries } from './RegistryEntries'
import { RegistryOverrides, type OverrideKeyDraft } from './RegistryOverrides'
import { buttonClass, primaryButtonClass } from './registryTableClasses'
import styles from './ResourceRegistryPanel.module.css'

const tabClass = styles['resource-registry__tab']
const activeTabClass = styles['resource-registry__tab--active']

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

  const [draft, setDraft] = useState<ResourceRegistrySnapshot>(() =>
    structuredClone({ categories, overrides, entries }),
  )

  const categoryDraft = useRegistryCategories(draft.categories, setDraft, setError)
  const [ovEdits, setOvEdits] = useState<Record<string, OverrideKeyDraft>>({})
  useDraftState(
    documentKey(draft) !== documentKey({ categories, overrides, entries }) ||
      categoryDraft.hasPendingIds ||
      Object.keys(ovEdits).length > 0,
  )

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
    setOvEdits(prev => {
      const next = { ...prev }
      Reflect.deleteProperty(next, key)
      return next
    })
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
  }

  /**
   * Replace or clear the alias while retaining the resource identity.
   * @param fullId - Full resource ID of the entry.
   * @param displayName - New alias, or undefined to clear it.
   */
  const setEntryAlias = (fullId: string, displayName: string | undefined) => {
    setDraft(prev => ({
      ...prev,
      entries: { ...prev.entries, [fullId]: { ...prev.entries[fullId], displayName, fullId } },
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
      categoryDraft.resetIds()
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
      categoryDraft.resetIds()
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
          {tab === 'categories' && <RegistryCategories {...categoryDraft.fields} />}

          {tab === 'overrides' && (
            <RegistryOverrides
              overrideEntries={overrideEntries}
              categoryIds={categoryIds}
              keyDrafts={ovEdits}
              onKeyChange={(id, edit) => setOvEdits(previous => ({ ...previous, [id]: edit }))}
              onCommitKey={commitOverrideKey}
              onUpdate={updateOvDraft}
              onRemove={removeOvDraft}
              onAdd={handleAddOverride}
            />
          )}

          {tab === 'entries' && (
            <RegistryEntries
              entries={draft.entries}
              categories={categories}
              onAliasChange={setEntryAlias}
              onRemove={removeEntryDraft}
            />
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
