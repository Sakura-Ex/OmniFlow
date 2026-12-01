import { classNames } from '@/common/components/classNames'
import { Combobox } from '@/common/components/Combobox'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'
import type { UnitOverride } from '@/common/types/registry'
import { parseResourceId } from '@/common/utils/resourceId'
import {
  dangerButtonClass,
  primaryButtonClass,
  tableClass,
  tableHeaderClass,
  tableRowClass,
} from './registryTableClasses'
import styles from './ResourceRegistryPanel.module.css'

/** Category and asset text being edited for one override key. */
export interface OverrideKeyDraft {
  cat: string
  asset: string
}

/** Edit per-resource units and their identifiers within the panel's registry draft.
 * @param props - Override rows, pending identifiers and parent-owned draft actions.
 * @param props.overrideEntries - Addressed overrides in display order.
 * @param props.categoryIds - Categories available in the current registry draft.
 * @param props.keyDrafts - Uncommitted identifier fields for each addressed row.
 * @param props.onKeyChange - Stage both parts of the resource key.
 * @param props.onCommitKey - Validate and rekey the draft row.
 * @param props.onUpdate - Change the unit override field.
 * @param props.onRemove - Drop a row and its pending edits.
 * @param props.onAdd - Insert a new temporary override.
 * @returns The override table and its editing controls.
 */
export function RegistryOverrides({
  overrideEntries,
  categoryIds,
  keyDrafts,
  onKeyChange,
  onCommitKey,
  onUpdate,
  onRemove,
  onAdd,
}: {
  overrideEntries: readonly (readonly [string, UnitOverride])[]
  categoryIds: readonly string[]
  keyDrafts: Readonly<Record<string, OverrideKeyDraft>>
  onKeyChange: (id: string, edit: OverrideKeyDraft) => void
  onCommitKey: (id: string) => void
  onUpdate: (id: string, patch: Partial<UnitOverride>) => void
  onRemove: (id: string) => void
  onAdd: () => void
}) {
  const { t } = useTranslation()
  return (
    <>
      <p className={styles['resource-registry__hint']}>{t('editor.overrideHint')}</p>

      <div className={styles['resource-registry__list-section']}>
        <div className={classNames(tableClass, styles['resource-registry__table--overrides'])}>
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
            const edit = keyDrafts[fullId]
            const displayCat = edit?.cat ?? cat
            const displayAsset = edit?.asset ?? asset

            return (
              <div className={tableRowClass} key={fullId}>
                <Combobox
                  value={displayCat}
                  onChange={cat => onKeyChange(fullId, { cat, asset: displayAsset })}
                  onBlur={() => onCommitKey(fullId)}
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
                  onChange={e => onKeyChange(fullId, { cat: displayCat, asset: e.target.value })}
                  onBlur={() => onCommitKey(fullId)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') onCommitKey(fullId)
                  }}
                  className={styles['resource-registry__mono']}
                />
                <input
                  type="text"
                  placeholder={t('editor.noOverride')}
                  value={ov.unit_override ?? ''}
                  onChange={e => onUpdate(fullId, { unit_override: e.target.value || undefined })}
                  className={styles['resource-registry__mono']}
                />
                <button className={dangerButtonClass} onClick={() => onRemove(fullId)}>
                  {t('editor.delete')}
                </button>
              </div>
            )
          })}

          <button className={primaryButtonClass} onClick={onAdd} style={{ justifySelf: 'start' }}>
            <Icon name="plus" size={14} /> {t('editor.addOverride')}
          </button>
        </div>
      </div>
    </>
  )
}
