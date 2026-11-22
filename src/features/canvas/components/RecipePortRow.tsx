import type { CSSProperties } from 'react'
import { Handle, Position } from 'reactflow'
import { t } from '@/common/i18n'
import type { NodeDisplayMode } from '@/common/types/nodeDisplay'
import type { ResourceIo } from '@/common/types/resource'
import { classNames } from '@/common/components/classNames'
import type { RecipeCardPort } from './useRecipeCardPorts'
import { NodeQuantity, NodeResourceIdentity, NodeResourceRow } from './nodes/NodeResource'
import { NodeDetails } from './nodes/NodePresentation'
import { GlobalPortIcon } from './nodes/GlobalPortIcon'
import { PortSupplyStatus } from './nodes/PortSupplyStatus'
import { PortPolicyBadge } from './nodes/PortPolicyBadge'
import styles from './RecipeNode.module.css'

/** Display a resolved port with its policy, quantities and persistent connection anchor.
 * @param props - Resolved port values and their card presentation.
 * @param props.entry - The port projection shared with the equipment coefficients.
 * @param props.mode - Canvas display density.
 * @param props.direction - Direction used by flow handles and supply markers.
 * @returns A resource list item with its inspection controls.
 */
export function RecipePortRow({
  entry,
  mode,
  direction,
}: {
  entry: RecipeCardPort
  mode: NodeDisplayMode
  direction: ResourceIo
}) {
  const {
    port,
    portId,
    definition: category,
    resourceName,
    actual,
    policy,
    presentation,
    formatRate,
    probabilityLabel,
  } = entry
  const inventory = port.consumable === false || port.probability === 0
  const input = direction === 'input'
  const details = `${presentation.amount} · ${probabilityLabel}`
  return (
    <NodeResourceRow
      mode={mode}
      className={styles.port}
      style={{ '--port-color': category.themeColor } as CSSProperties}
      identity={
        <NodeResourceIdentity
          name={resourceName || t('canvas.unnamed_resource')}
          title={`${resourceName} (${port.id})`}
        >
          {inventory && <span className={styles.inventoryTag}>{t('canvas.inventory')}</span>}
          <PortSupplyStatus
            name={resourceName || t('canvas.this_input')}
            policy={input && !inventory ? policy : undefined}
            formatAmount={formatRate}
          />
        </NodeResourceIdentity>
      }
      actual={
        <NodeQuantity
          value={presentation.rateNumber}
          unit={presentation.rateUnit}
          title={actual === undefined ? t('shell.idle') : presentation.rate}
        />
      }
      policy={
        <PortPolicyBadge
          presentation={mode === 'detailed' ? 'detailed' : 'summary'}
          policy={policy}
          formatQuantity={presentation.formatQuantity}
          formatAmount={formatRate}
        />
      }
      details={details}
      detailsTitle={details}
      auxiliaryAction={
        mode === 'detailed' && (
          <NodeDetails
            inline
            title={resourceName || port.id}
            label={`${resourceName || port.id} · ${t('canvas.nodeDetails')}`}
          >
            <p>{details}</p>
            <p>{actual === undefined ? t('shell.idle') : presentation.rate}</p>
            <PortPolicyBadge
              policy={policy}
              formatQuantity={presentation.formatQuantity}
              formatAmount={formatRate}
            />
          </NodeDetails>
        )
      }
      port={
        port.routing_mode === 'global' ? (
          <GlobalPortIcon portId={portId} direction={direction} />
        ) : (
          <Handle
            id={portId}
            type={input ? 'target' : 'source'}
            position={input ? Position.Left : Position.Right}
            className={classNames(styles.handle, input ? styles.left : styles.right)}
          />
        )
      }
    />
  )
}
