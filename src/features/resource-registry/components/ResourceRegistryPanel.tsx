import { useTranslation } from '@/common/i18n'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { useDraftState } from '@/common/components/DraftStateContext'
import { documentKey } from '@/common/utils/saveBaseline'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { classNames } from '@/common/components/classNames'
import { useState } from 'react'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import type { ResourceRegistrySnapshot } from '../resourceDependencies'
import { useRegistryCategories } from './useRegistryCategories'
import { useRegistryOverrides } from './useRegistryOverrides'
import modalStyles from '@/common/components/Modal.module.css'
import { RegistryCategories } from './RegistryCategories'
import { RegistryEntries } from './RegistryEntries'
import { RegistryOverrides } from './RegistryOverrides'
import { buttonClass, primaryButtonClass } from './registryTableClasses'
import styles from './ResourceRegistryPanel.module.css'

const tabClass = styles['resource-registry__tab']
const activeTabClass = styles['resource-registry__tab--active']

/** Props for the `ResourceRegistryPanel` component. */
type ResourceRegistryPanelProps = {
  onClose: () => void
  embedded?: boolean
}

const tabs = [
  ['categories', 'editor.categories'],
  ['overrides', 'editor.overrides'],
  ['entries', 'editor.usedResources'],
] as const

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

  const [tab, setTab] = useState<(typeof tabs)[number][0]>('categories')

  const [draft, setDraft] = useState<ResourceRegistrySnapshot>(() =>
    structuredClone({ categories, overrides, entries }),
  )

  const categoryDraft = useRegistryCategories(draft.categories, setDraft, setError)
  const overrideDraft = useRegistryOverrides(draft, setDraft, setError)
  useDraftState(
    documentKey(draft) !== documentKey({ categories, overrides, entries }) ||
      categoryDraft.hasPendingIds ||
      overrideDraft.hasPendingKeys,
  )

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

  /** Reload the authoritative registry and clear pending identifiers after Apply or Reset. */
  const reloadDraft = () => {
    const { categories, overrides, entries } = useGlobalResourceTable.getState()
    setDraft(structuredClone({ categories, overrides, entries }))
    categoryDraft.resetIds()
    overrideDraft.resetKeys()
    setError('')
  }

  /**
   * Commit registry edits as one history entry and reload the validated draft.
   * @returns Whether the registry accepted the draft.
   */
  const handleApply = () => {
    try {
      commitEdit(() => apply(draft))
      reloadDraft()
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
    if (embedded) reloadDraft()
    else onClose()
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
          {tabs.map(([id, label]) => (
            <button
              key={id}
              className={classNames(tabClass, tab === id && activeTabClass)}
              onClick={() => setTab(id)}
            >
              {t(label)}
            </button>
          ))}
        </div>

        <div className={styles['resource-registry__body']}>
          {tab === 'categories' && <RegistryCategories {...categoryDraft.fields} />}

          {tab === 'overrides' && <RegistryOverrides {...overrideDraft.fields} />}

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
