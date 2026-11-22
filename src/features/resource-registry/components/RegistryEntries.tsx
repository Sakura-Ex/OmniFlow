import { useTranslation } from '@/common/i18n'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import type { ResourceEntry, ResourceCategoryDef } from '@/common/types/registry'
import { parseResourceId } from '@/common/utils/resourceId'
import {
  dangerButtonClass,
  tableClass,
  tableHeaderClass,
  tableRowClass,
} from './registryTableClasses'
import styles from './ResourceRegistryPanel.module.css'

/** Show resource identities and edit their aliases within the panel's pending draft.
 * @param props - Draft entries, saved categories and parent-owned edit callbacks.
 * @param props.entries - Entries in the current registry draft.
 * @param props.categories - Committed category labels and base units.
 * @param props.onAliasChange - Replace or clear an entry's display name.
 * @param props.onRemove - Remove an entry from the pending draft.
 * @returns The used resources table and its empty state.
 */
export function RegistryEntries({
  entries,
  categories,
  onAliasChange,
  onRemove,
}: {
  entries: Readonly<Record<string, ResourceEntry>>
  categories: Readonly<Record<string, ResourceCategoryDef>>
  onAliasChange: (fullId: string, displayName: string | undefined) => void
  onRemove: (fullId: string) => void
}) {
  const { t } = useTranslation()
  const entryList = Object.entries(entries)
  return (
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
                  onChange={e => onAliasChange(fullId, e.target.value || undefined)}
                />
                <span style={{ fontSize: 12, opacity: 0.7 }}>
                  {categoryDisplayName(catId, catDef?.displayName ?? catId)}
                  {catDef ? ` (${catDef.base_unit})` : ''}
                </span>
                <button className={dangerButtonClass} onClick={() => onRemove(fullId)}>
                  {t('editor.delete')}
                </button>
              </div>
            )
          })}
          {entryList.length === 0 && (
            <p style={{ padding: 12, fontSize: 12, opacity: 0.5 }}>{t('editor.registryEmpty')}</p>
          )}
        </div>
      </div>
    </>
  )
}
