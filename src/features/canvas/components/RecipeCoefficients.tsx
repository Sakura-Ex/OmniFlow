import { t } from '@/common/i18n'
import { InspectNetworkButton } from '@/features/calculation/components/InspectNetworkButton'
import type { RecipeCardPort } from './useRecipeCardPorts'
import { PortPolicyBadge } from './nodes/PortPolicyBadge'
import styles from './RecipeNode.module.css'

/** List per-machine coefficients, verified throughput and policies in the node details dialog.
 * @param props - Recipe node and ports in computation order.
 * @param props.nodeId - Node targeted by network inspection.
 * @param props.ports - Resolved material and utility ports.
 * @returns One coefficient entry per persistent port.
 */
export function RecipeCoefficients({ nodeId, ports }: { nodeId: string; ports: RecipeCardPort[] }) {
  return (
    <ul className={styles.coefficients}>
      {ports.map(({ port, portId, presentation, probabilityLabel, policy, actual, formatRate }) => (
        <li key={portId}>
          <span>
            {port.id}
            <InspectNetworkButton nodeId={nodeId} portId={portId} />
            <small>
              {port.routing_mode === 'global'
                ? `${t('canvas.global_bus')}: ${policy?.scopeId ?? 'document'} / ${policy?.busId ?? 'default'}`
                : portId}
            </small>
          </span>
          <span>
            {presentation.amount}
            <small>{actual === undefined ? t('shell.idle') : presentation.rate}</small>
            <small>{probabilityLabel}</small>
            <PortPolicyBadge
              policy={policy}
              formatQuantity={presentation.formatQuantity}
              formatAmount={formatRate}
            />
          </span>
        </li>
      ))}
    </ul>
  )
}
