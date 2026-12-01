import { classNames } from '@/common/components/classNames'
import { Combobox } from '@/common/components/Combobox'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'
import type { ResourceCategoryDef } from '@/common/types/registry'
import type { TimeBase } from '@/common/types/resource'
import {
  dangerButtonClass,
  primaryButtonClass,
  tableClass,
  tableHeaderClass,
  tableRowClass,
} from './registryTableClasses'
import styles from './ResourceRegistryPanel.module.css'

/** Edit category definitions and pending identifiers within the panel's registry draft.
 * @param props - Current category rows and their draft actions.
 * @param props.categoryEntries - Registry keys and definitions in display order.
 * @param props.newCatIds - Uncommitted identity text for temporary category rows.
 * @param props.onIdChange - Stage an identifier as the user types.
 * @param props.onCommitId - Validate an identifier on blur or Enter.
 * @param props.onUpdate - Change fields of one draft category.
 * @param props.onRemove - Remove the addressed draft category.
 * @param props.onAdd - Append a temporary category using an unused color.
 * @returns The category table with its editing controls.
 */
export function RegistryCategories({
  categoryEntries,
  newCatIds,
  onIdChange,
  onCommitId,
  onUpdate,
  onRemove,
  onAdd,
}: {
  categoryEntries: readonly (readonly [string, ResourceCategoryDef])[]
  newCatIds: Readonly<Record<string, string>>
  onIdChange: (id: string, text: string) => void
  onCommitId: (id: string) => void
  onUpdate: (id: string, patch: Partial<ResourceCategoryDef>) => void
  onRemove: (id: string) => void
  onAdd: () => void
}) {
  const { t } = useTranslation()
  return (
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
                    onChange={e => onIdChange(id, e.target.value)}
                    onBlur={() => onCommitId(id)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') onCommitId(id)
                    }}
                    className={styles['resource-registry__mono']}
                  />
                ) : (
                  <span className={styles['resource-registry__mono']}>{id}</span>
                )}
                <input
                  type="text"
                  value={def.displayName}
                  onChange={e => onUpdate(id, { displayName: e.target.value })}
                />
                <input
                  type="text"
                  value={def.base_unit}
                  onChange={e => onUpdate(id, { base_unit: e.target.value })}
                  className={styles['resource-registry__mono']}
                />
                <Combobox
                  aria-label={t('editor.preferredMeasure')}
                  value={def.preferred_time_base}
                  onChange={value => onUpdate(id, { preferred_time_base: value as TimeBase })}
                  options={[
                    { value: 'rate_per_sec', label: t('editor.perSecond') },
                    { value: 'rate_per_tick', label: t('editor.perTick') },
                    { value: 'per_cycle', label: t('editor.perCycle') },
                  ]}
                />
                <input
                  type="color"
                  value={def.themeColor}
                  onChange={e => onUpdate(id, { themeColor: e.target.value })}
                  className={styles['resource-registry__color-input']}
                />
                <button className={dangerButtonClass} onClick={() => onRemove(id)}>
                  {t('editor.delete')}
                </button>
              </div>
            )
          })}

          <button className={primaryButtonClass} onClick={onAdd} style={{ justifySelf: 'start' }}>
            <Icon name="plus" size={14} /> {t('editor.addCategory')}
          </button>
        </div>
      </div>
    </>
  )
}
