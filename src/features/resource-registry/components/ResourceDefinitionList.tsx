import { useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import { classNames } from '@/common/components/classNames'
import { useMemo, type CSSProperties } from 'react'
import { ResourceDefinitionRow, type ResourceDefinitionRowProps } from './ResourceDefinitionRow'
import type { ColumnDef } from './ResourceDefinitionRow.config'
import styles from './ResourceDefinitionRow.module.css'

/** Props for the `ResourceDefinitionList` component. */
type ResourceDefinitionListProps<
  T extends Record<string, unknown> & { _uid?: string; portId?: string },
> = {
  items: T[]
  columns: ColumnDef[]

  emptyMessage?: string
  addLabel?: string

  onUpdateItem: (index: number, patch: Partial<T>) => void
  onAddItem: () => void
  onRemoveItem: (index: number) => void
  onToggleRoutingItem?: (index: number) => void
  onIoTToggleItem?: (index: number, item: T) => void

  rateMap?: Map<string, number>
  suggestions?: string[]
  categoryOptions?: { id: string; displayName: string }[]
  probabilityLabel?: string

  getRoutingLocked?: (item: T) => boolean
  getAmountLocked?: (item: T) => boolean
  getCanDelete?: (item: T) => boolean
  getRowLabel?: (item: T) => string
  getUnitSuffix?: (item: T) => string
  getCategoryLocked?: (item: T) => boolean
  getIdLocked?: (item: T) => boolean
  getTimeBaseLocked?: (item: T) => boolean
  getProbabilityLocked?: (item: T) => boolean
  getIoToggleLocked?: (item: T) => boolean
}

/**
 * Renders a table-like list of resource definition rows with configurable columns,
 * add/remove behaviour, routing toggles and category options.
 * @param root0
 * @param root0.items
 * @param root0.columns
 * @param root0.emptyMessage
 * @param root0.addLabel
 * @param root0.onUpdateItem
 * @param root0.onAddItem
 * @param root0.onRemoveItem
 * @param root0.onToggleRoutingItem
 * @param root0.onIoTToggleItem
 * @param root0.rateMap
 * @param root0.suggestions
 * @param root0.categoryOptions
 * @param root0.probabilityLabel
 * @param root0.getRoutingLocked
 * @param root0.getAmountLocked
 * @param root0.getCanDelete
 * @param root0.getRowLabel
 * @param root0.getUnitSuffix
 * @param root0.getCategoryLocked
 * @param root0.getIdLocked
 * @param root0.getTimeBaseLocked
 * @param root0.getProbabilityLocked
 * @param root0.getIoToggleLocked
 * @returns Rendered JSX for the resource definition list.
 */
export function ResourceDefinitionList<
  T extends Record<string, unknown> & { _uid?: string; portId?: string },
>({
  items,
  columns,
  emptyMessage,
  addLabel,
  onUpdateItem,
  onAddItem,
  onRemoveItem,
  onToggleRoutingItem,
  onIoTToggleItem,
  rateMap,
  suggestions,
  categoryOptions,
  probabilityLabel,
  getRoutingLocked,
  getAmountLocked,
  getCanDelete,
  getRowLabel,
  getUnitSuffix,
  getCategoryLocked,
  getIdLocked,
  getTimeBaseLocked,
  getProbabilityLocked,
  getIoToggleLocked,
}: ResourceDefinitionListProps<T>) {
  const { t } = useTranslation()
  const gridTemplate = useMemo(() => columns.map(c => c.width ?? 'auto').join(' '), [columns])

  return (
    <div className={styles.tableViewport}>
      <div
        className={classNames(styles.row, styles['row--resource-route-header'])}
        style={{ '--resource-columns': gridTemplate } as CSSProperties}
      >
        {columns.map(col => (
          <span
            className={styles['row-header-item']}
            key={col.id}
            title={col.headerKey ? t(col.headerKey) : undefined}
          >
            {col.headerKey ? t(col.headerKey) : ''}
          </span>
        ))}
      </div>

      {items.length === 0 && (
        <p className={styles.empty}>{emptyMessage ?? t('editor.emptyResources')}</p>
      )}

      {items.map((item, index) => {
        const rowProps: ResourceDefinitionRowProps = {
          item,
          index,
          columns,
          /**
           * Forward row edits as a patch to the list's item type.
           * @param i - Index of the edited row.
           * @param patch - Fields changed in the row.
           * @returns {void} Dispatches the patch to the list's update callback.
           */
          onUpdate: (i, patch) => onUpdateItem(i, patch as Partial<T>),
          onRemove: onRemoveItem,
          onToggleRouting: onToggleRoutingItem,
          onIoTToggle: onIoTToggleItem ? () => onIoTToggleItem(index, item) : undefined,
          previewRate: rateMap?.get(item.portId ?? ''),
          suggestions,
          categoryOptions,
          probabilityLabel,
          routingLocked: getRoutingLocked?.(item),
          amountLocked: getAmountLocked?.(item),
          canDelete: getCanDelete?.(item) ?? true,
          rowLabel: getRowLabel?.(item),
          unitSuffix: getUnitSuffix?.(item),
          categoryLocked: getCategoryLocked?.(item),
          idLocked: getIdLocked?.(item),
          timeBaseLocked: getTimeBaseLocked?.(item),
          probabilityLocked: getProbabilityLocked?.(item),
          ioToggleLocked: getIoToggleLocked?.(item),
        }

        return <ResourceDefinitionRow key={item._uid ?? `row-${index}`} {...rowProps} />
      })}

      <button
        className={classNames(styles.btn, styles['btn--ghost'])}
        onClick={onAddItem}
        style={{ marginTop: items.length > 0 ? 4 : 0 }}
        type="button"
      >
        <Icon name="plus" size={14} /> {addLabel ?? t('editor.add')}
      </button>
    </div>
  )
}
