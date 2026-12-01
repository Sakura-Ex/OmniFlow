import { Icon } from '@/common/components/Icon'
import { t, useTranslation } from '@/common/i18n'
import { generateId } from '@/common/utils/id'
import type { SplitterNodeData } from '@/common/schemas/splitter.schema'
import { classNames } from '@/common/components/classNames'
import styles from './SplitterNode.module.css'

/** Resource identity, capacity and branch editing fields for an open splitter draft.
 * @param props - Draft state and staging callbacks owned by the draft hook.
 * @param props.shown - Definition currently displayed, draft while editing.
 * @param props.change - Stages an edited splitter definition.
 * @param props.setResource - Applies a resource field across all splitter ports.
 * @returns The advanced editor section rendered while editing is open.
 */
export function SplitterAdvancedEditor({
  shown,
  change,
  setResource,
}: {
  shown: SplitterNodeData
  change: (next: SplitterNodeData) => void
  setResource: (field: 'id' | 'category', value: string) => void
}) {
  useTranslation()
  return (
    <section
      className={classNames(styles.editor, 'nodrag nowheel')}
      aria-label={t('canvas.advanced_splitter_settings')}
    >
      <label>
        {t('canvas.resource_category')}
        <input
          value={shown.input.category}
          onChange={event => setResource('category', event.target.value)}
        />
      </label>
      <label>
        {t('canvas.resource_id')}
        <input value={shown.input.id} onChange={event => setResource('id', event.target.value)} />
      </label>
      <label>
        {t('canvas.throughput_limit')}
        <input
          type="number"
          min="0"
          step="any"
          placeholder={t('canvas.noLimit')}
          value={shown.capacity ?? ''}
          onChange={event =>
            change({
              ...shown,
              capacity: event.target.value === '' ? null : Number(event.target.value),
            })
          }
        />
      </label>
      <div className={styles.branchControls}>
        {shown.outputs.map((output, index) => (
          <button
            type="button"
            key={output.portId}
            onClick={() =>
              change({
                ...shown,
                outputs: shown.outputs.filter(item => item.portId !== output.portId),
              })
            }
            aria-label={t('canvas.delete_branch', { p0: index + 1 })}
          >
            <Icon name="minus" size={13} /> {t('canvas.branch')} {index + 1}
          </button>
        ))}
        <button
          type="button"
          onClick={() =>
            change({
              ...shown,
              outputs: [...shown.outputs, { ...shown.input, portId: generateId(), ratio: 0 }],
            })
          }
        >
          <Icon name="plus" size={13} /> {t('canvas.branch')}
        </button>
      </div>
      <p>{t('canvas.splitter_weight_help')}</p>
    </section>
  )
}
