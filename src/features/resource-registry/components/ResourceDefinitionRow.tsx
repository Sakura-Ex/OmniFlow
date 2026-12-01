import { useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import { classNames } from '@/common/components/classNames'
import type { UnitExpression } from '@/common/types/units'
import {
  ResourceCategoryField,
  ResourceIdField,
  ResourceUnitField,
} from './ResourceDefinitionFields'
import { Combobox } from '@/common/components/Combobox'
import type { TimeBase } from '@/common/types/resource'
import type { ColumnDef } from './ResourceDefinitionRow.config'
import { TIME_BASE_OPTIONS } from './ResourceDefinitionRow.config'
import styles from './ResourceDefinitionRow.module.css'
import { useState, type CSSProperties } from 'react'
import { useResourceDefinitionUnits } from './useResourceDefinitionUnits'

/**
 *
 */
type RowItem = {
  unit?: UnitExpression
  displayUnit?: UnitExpression
  category?: string
  id?: string
  amount?: number
  time_base?: TimeBase
  routing_mode?: string
  routing_locked?: boolean
  consumable?: boolean
  probability?: number
  is_utility?: boolean
  is_utility_output?: boolean
  _uid?: string
  amount_mutable?: boolean
}

/** Props for the `ResourceDefinitionRow` component. */
export interface ResourceDefinitionRowProps {
  item: RowItem
  index: number
  columns: ColumnDef[]

  onUpdate: (index: number, patch: Record<string, unknown>) => void
  onRemove: (index: number) => void
  onToggleRouting?: (index: number) => void
  onIoTToggle?: (index: number) => void

  previewRate?: number
  unitSuffix?: string
  suggestions?: string[]
  categoryOptions?: { id: string; displayName: string }[]
  probabilityLabel?: string
  routingLocked?: boolean
  amountLocked?: boolean
  canDelete?: boolean
  rowLabel?: string
  categoryLocked?: boolean
  idLocked?: boolean
  timeBaseLocked?: boolean
  probabilityLocked?: boolean
  ioToggleLocked?: boolean
}

/**
 * Renders a single row in a resource definition table.
 * @param props - Resource data, visible columns and the owning editor's actions.
 * @returns Rendered JSX for the resource definition row.
 */
export function ResourceDefinitionRow(props: ResourceDefinitionRowProps) {
  const {
    item,
    index,
    columns,
    onUpdate,
    onRemove,
    onToggleRouting,
    onIoTToggle,
    previewRate,
    unitSuffix,
    suggestions,
    categoryOptions,
    routingLocked,
    amountLocked,
    canDelete,
    rowLabel,
    categoryLocked,
    idLocked,
    timeBaseLocked,
    probabilityLocked,
    ioToggleLocked,
  } = props
  const { t } = useTranslation()
  const { validCategory, expression, rateText } = useResourceDefinitionUnits(item, previewRate)
  const gridTemplate = columns.map(c => c.width ?? 'auto').join(' ')
  const [expanded, setExpanded] = useState(false)
  const advancedColumns = columns.filter(column => column.id === 'probability')
  const probability = item.consumable === false ? 0 : (item.probability ?? 1)
  const primaryColumns = columns.filter(column => column.id !== 'probability')

  /**
   * Select the editor control configured for the requested resource field.
   * @param col - Column definition for the field.
   * @returns The control for that column.
   */
  const renderControl = (col: ColumnDef) => {
    switch (col.id) {
      case 'id':
        return (
          <ResourceIdField
            id={item.id}
            locked={idLocked}
            suggestions={suggestions}
            update={patch => onUpdate(index, patch)}
          />
        )

      case 'unit':
        return (
          <ResourceUnitField
            validCategory={validCategory}
            expression={expression}
            amount={item.amount}
            displayExpression={item.displayUnit}
            onDisplayChange={displayUnit => onUpdate(index, { displayUnit })}
            onChange={(unit, amount) => onUpdate(index, { unit, amount })}
          />
        )

      case 'amount':
        return (
          <div className={styles['input-wrap']} data-has-suffix={!!unitSuffix} key={col.id}>
            <input
              type="number"
              min={0}
              aria-label={col.headerKey ? t(col.headerKey) : t('editor.amount')}
              value={item.amount ?? 1}
              disabled={amountLocked}
              onChange={e => onUpdate(index, { amount: Number(e.target.value) })}
            />
            {unitSuffix && <span className={styles['input-suffix']}>{unitSuffix}</span>}
          </div>
        )

      case 'time_base':
        return (
          <Combobox
            key={col.id}
            aria-label={t('editor.timeBase')}
            value={item.time_base ?? 'per_cycle'}
            disabled={timeBaseLocked}
            options={TIME_BASE_OPTIONS.map(option => ({ ...option, label: t(option.labelKey) }))}
            onChange={value => onUpdate(index, { time_base: value })}
          />
        )

      case 'category':
        return (
          <ResourceCategoryField
            category={item.category}
            locked={categoryLocked}
            options={categoryOptions}
            onChange={value => onUpdate(index, { category: value })}
          />
        )

      case 'probability':
        return (
          <div className={styles['input-wrap']} key={col.id}>
            <input
              type="number"
              min={0}
              max={1}
              aria-label={col.headerKey ? t(col.headerKey) : t('editor.consumptionChance')}
              step={0.01}
              disabled={probabilityLocked}
              value={probability}
              onChange={e => {
                const v = Math.max(0, Math.min(1, Number(e.target.value) || 0))
                onUpdate(index, {
                  consumable: v === 0 ? false : undefined,
                  probability: v,
                })
              }}
            />
          </div>
        )

      case 'routing':
        return (
          <label
            key={col.id}
            className={styles.routingCell}
            title={routingLocked ? t('editor.routingLocked') : t('editor.routingHint')}
          >
            <input
              className={styles.routingCheckbox}
              type="checkbox"
              checked={item.routing_mode === 'global'}
              aria-label={`${item.id || t('editor.unnamedResource')}: ${t('editor.global')}`}
              disabled={routingLocked}
              onChange={() => onToggleRouting?.(index)}
            />
            {item.routing_mode === 'global' && (
              <span className={styles.routingMark}>
                <Icon name="check" size={14} />
              </span>
            )}
          </label>
        )

      case 'delete':
        return (
          <button
            key={col.id}
            className={classNames(styles['icon-action'], styles['icon-action--danger'])}
            onClick={() => onRemove(index)}
            title={canDelete === false ? t('editor.cannotDelete') : t('editor.delete')}
            aria-label={t('editor.delete')}
            disabled={canDelete === false}
            type="button"
          >
            <Icon name={canDelete === false ? 'lock' : 'close'} />
          </button>
        )

      case 'preview_rate':
        return (
          <span
            className={styles['row-rate']}
            title={`${t('editor.previewRateHint')} · ${rateText}`}
            key={col.id}
          >
            {rateText}
          </span>
        )

      case 'label':
        return (
          <span className={styles['row-label']} key={col.id}>
            {rowLabel ?? ''}
          </span>
        )

      case 'spacer':
        return <span key={col.id} />

      case 'io_toggle':
        return (
          <button
            key={col.id}
            className={classNames(styles['io-btn'], item.is_utility_output && styles['is-output'])}
            onClick={() => onIoTToggle?.(index)}
            title={
              item.is_utility_output ? t('editor.utilityOutputHint') : t('editor.utilityInputHint')
            }
            disabled={ioToggleLocked}
            type="button"
          >
            {item.is_utility_output ? t('editor.outputShort') : t('editor.inputShort')}
          </button>
        )

      default:
        return null
    }
  }
  /**
   * Wrap a resource editor control with its layout and column metadata.
   * @param col - Column definition that identifies the field and its order.
   * @returns The resource editor cell.
   */
  const renderCell = (col: ColumnDef) => (
    <div
      key={col.id}
      className={styles.cell}
      data-column={col.id}
      style={{ '--field-order': columns.indexOf(col) } as CSSProperties}
    >
      {col.headerKey && <span className={styles.cellLabel}>{t(col.headerKey)}</span>}
      {renderControl(col)}
    </div>
  )

  return (
    <div
      className={classNames(styles.row, styles['row--resource-route'])}
      style={{ '--resource-columns': gridTemplate } as CSSProperties}
    >
      {primaryColumns.map(renderCell)}
      {advancedColumns.length > 0 && (
        <>
          <button
            type="button"
            className={styles.moreFields}
            aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}
          >
            <span>
              {t('canvas.advanced_settings')}
              {probability !== 1 && ` · ${probability}`}
            </span>
            <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={12} />
          </button>
          <div className={styles.advancedFields} data-expanded={expanded}>
            {advancedColumns.map(renderCell)}
          </div>
        </>
      )}
    </div>
  )
}
