import { InspectNetworkButton } from '@/features/calculation/components/InspectNetworkButton'
import { Icon } from '@/common/components/Icon'
import { classNames } from '@/common/components/classNames'
import { t, useTranslation } from '@/common/i18n'
import { NodeDetails } from './nodes/NodePresentation'
import { type SplitterNodeDataWithThroughputs } from './useSplitterDraft'
import styles from './SplitterNode.module.css'

/** Committed allocation details and the advanced editor toggle owned by one splitter.
 * @param props - Splitter identity, committed and shown data, and display formatting.
 * @param props.id - Persistent splitter identity.
 * @param props.data - Serializable allocation and verified port throughputs.
 * @param props.shown - Definition currently displayed, draft while editing.
 * @param props.resourceName - Registry display name for the splitter resource.
 * @param props.suffix - Unit suffix for rate display.
 * @param props.rate - Formatter for canonical per-second branch rates.
 * @param props.advanced - Whether the advanced editor is open.
 * @param props.onToggleAdvanced - Opens or closes the advanced editor on behalf of the draft owner.
 * @returns The details dialog trigger and the settings toggle button.
 */
export function SplitterNodeDetails({
  id,
  data,
  shown,
  resourceName,
  suffix,
  rate,
  advanced,
  onToggleAdvanced,
}: {
  id: string
  data: SplitterNodeDataWithThroughputs
  shown: SplitterNodeDataWithThroughputs
  resourceName: string
  suffix: string
  rate: (value: number | undefined) => string
  advanced: boolean
  onToggleAdvanced: () => void
}) {
  useTranslation()
  const inputRate = data.port_throughputs?.[data.input.portId]
  return (
    <>
      <NodeDetails title={t('canvas.splitter')}>
        <dl>
          <dt>{t('canvas.resource_id')}</dt>
          <dd>
            {resourceName} · {shown.input.category} / {shown.input.id}
          </dd>
          <dt>{t('canvas.throughput_limit')}</dt>
          <dd>
            {shown.capacity === null ? t('canvas.unlimited') : `${rate(shown.capacity)} ${suffix}`}
          </dd>
          <dt>{t('canvas.actual_flow')}</dt>
          <dd>
            {rate(inputRate)} {suffix}
          </dd>
          {data.outputs.map((output, index) => (
            <div key={output.portId}>
              <dt>
                {t('canvas.branch')} {index + 1}
              </dt>
              <dd>
                {Number((output.ratio * 100).toPrecision(12))}% ·{' '}
                {rate(data.port_throughputs?.[output.portId])} {suffix}
                <br />
                {output.portId}
              </dd>
            </div>
          ))}
        </dl>
        <InspectNetworkButton nodeId={id} portId={shown.input.portId} />
        {data.outputs.map(output => (
          <div key={output.portId}>
            {output.portId} <InspectNetworkButton nodeId={id} portId={output.portId} />
          </div>
        ))}
      </NodeDetails>
      <button
        type="button"
        className={classNames(styles.iconButton, 'nodrag nopan')}
        aria-label={t('canvas.splitter_settings')}
        aria-expanded={advanced}
        title={t('canvas.resource_throughput_limit_and_branches')}
        onClick={onToggleAdvanced}
      >
        <Icon name="settings" size={15} />
      </button>
    </>
  )
}
