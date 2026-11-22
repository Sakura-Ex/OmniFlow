import type { ReactNode } from 'react'
import { Handle, Position } from 'reactflow'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { t, useTranslation } from '@/common/i18n'
import type { ResourceCategoryDef } from '@/common/types/registry'
import type { NodeDisplayMode } from '@/common/types/nodeDisplay'
import { classNames } from '@/common/components/classNames'
import { NodeResourceLayout } from './nodes/NodeFrame'
import { NodeCategoryHeading, NodeResourceIdentity, NodeResourceRow } from './nodes/NodeResource'
import { type SplitterDraft, type SplitterNodeDataWithThroughputs } from './useSplitterDraft'
import styles from './SplitterNode.module.css'

/** Port rows, draft actions and diagnostics for one splitter card.
 * @param props - Splitter data, draft state, display formatting and editor children.
 * @param props.data - Serializable allocation and verified port throughputs.
 * @param props.draft - Editing state and staged actions owned by the draft hook.
 * @param props.category - Resolved resource category for the input heading.
 * @param props.displayMode - Canvas display density.
 * @param props.resourceName - Registry display name for the splitter resource.
 * @param props.suffix - Unit suffix for rate display.
 * @param props.rate - Formatter for canonical per-second branch rates.
 * @param props.children - Advanced editor rendered between the ports and the actions.
 * @returns Input and output port sections, editor, actions and diagnostics.
 */
export function SplitterPortSections({
  data,
  draft,
  category,
  displayMode,
  resourceName,
  suffix,
  rate,
  children,
}: {
  data: SplitterNodeDataWithThroughputs
  draft: SplitterDraft
  category: ResourceCategoryDef
  displayMode: NodeDisplayMode
  resourceName: string
  suffix: string
  rate: (value: number | undefined) => string
  children: ReactNode
}) {
  useTranslation()
  const { shown, shownWeights, dirty, advanced, normalized, weightError, error } = draft
  const { changeWeight, cancel, save } = draft
  const capacityText =
    shown.capacity === null ? t('canvas.unlimited') : `${rate(shown.capacity)} ${suffix}`
  return (
    <>
      <NodeResourceLayout className={styles.flow}>
        <section className={styles.input}>
          <h3>{t('canvas.inputs')}</h3>
          <NodeCategoryHeading
            as="div"
            label={categoryDisplayName(category.id, category.displayName)}
            color={category.themeColor}
          />
          <NodeResourceRow
            as="div"
            mode={displayMode}
            className={styles.inputPort}
            title={t('canvas.throughput_limit_standard_unitss', {
              p0: shown.input.category,
              p1: shown.input.id,
              p2: shown.capacity ?? t('canvas.unlimited'),
            })}
            identity={
              <NodeResourceIdentity
                name={resourceName || t('canvas.select_resource')}
                title={`${resourceName} (${shown.input.id})`}
              />
            }
            policy={
              (displayMode === 'detailed' || shown.capacity !== null) && (
                <span
                  className={styles.capacity}
                  title={`${t('canvas.throughput_limit')} ${capacityText}`}
                >
                  {t('canvas.throughput_limit')}{' '}
                  {shown.capacity === null
                    ? t('canvas.unlimited')
                    : `${rate(shown.capacity)} ${suffix}`}
                </span>
              )
            }
            port={
              <Handle
                type="target"
                position={Position.Left}
                id={shown.input.portId}
                className={styles.handle}
              />
            }
          />
        </section>
        <section className={styles.output}>
          <h3>{t('canvas.output_ratios')}</h3>
          <div className={styles.branches}>
            {shown.outputs.map((output, index) => (
              <div className={styles.outputPort} key={output.portId}>
                <label className={styles.ratioLabel}>
                  <span>
                    {t('canvas.branch')} {index + 1}
                  </span>
                  <input
                    className="nodrag nopan"
                    aria-label={t('canvas.branch_weight', { p0: index + 1 })}
                    type="text"
                    inputMode="decimal"
                    aria-invalid={
                      !(shownWeights[output.portId] ?? '0').trim() ||
                      !Number.isFinite(Number(shownWeights[output.portId] ?? '0')) ||
                      Number(shownWeights[output.portId] ?? '0') < 0 ||
                      undefined
                    }
                    value={shownWeights[output.portId] ?? '0'}
                    onChange={event => changeWeight(output.portId, event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Escape') {
                        event.preventDefault()
                        event.stopPropagation()
                        cancel()
                      } else if (event.key === 'Enter') {
                        event.preventDefault()
                        event.stopPropagation()
                        save()
                      }
                    }}
                  />
                </label>
                {data.outputs.some(port => port.portId === output.portId) && (
                  <Handle
                    type="source"
                    position={Position.Right}
                    id={output.portId}
                    className={styles.handle}
                  />
                )}
              </div>
            ))}
          </div>
        </section>
      </NodeResourceLayout>
      {children}
      {(dirty || advanced) && (
        <footer className={classNames(styles.actions, 'nodrag nopan')}>
          <span className={normalized.ok ? styles.total : styles.invalid}>
            {normalized.ok ? t('canvas.weights_valid') : weightError}
          </span>
          <button type="button" onClick={cancel}>
            {t('canvas.cancel')}
          </button>
          <button type="button" onClick={save}>
            {t('canvas.save')}
          </button>
        </footer>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {translateDiagnostic(error)}
        </p>
      )}
    </>
  )
}
