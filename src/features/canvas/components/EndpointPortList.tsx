import { Fragment } from 'react'
import { Handle, Position } from 'reactflow'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import type { EndpointPort, SourceNodeData, TargetNodeData } from '@/common/types/recipe'
import type { ResourceCategoryDef, ResourceEntry, UnitOverride } from '@/common/types/registry'
import type { NodeDisplayMode } from '@/common/types/nodeDisplay'
import { defaultResourceUnit } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { formatOpExRate } from '@/common/utils/format'
import { portKey } from '@/common/utils/portAddress'
import { portIdentity } from '@/common/utils/ports'
import { buildResourceId } from '@/common/utils/resourceId'
import type { NetworkPortConfiguration } from '@/features/calculation/networkConfig'
import { resolveCategoryDef } from '@/features/recipe/recipe.endpointNorm'
import { buildUnitSuffix } from '@/features/resource-registry/registry.units'
import { EndpointResourceRow } from './EndpointResourceRow'
import { GlobalPortIcon } from './nodes/GlobalPortIcon'
import { NodeResourceLayout } from './nodes/NodeFrame'
import { NodeCategoryHeading, NodeResourceIdentity } from './nodes/NodeResource'
import { PortPolicyBadge } from './nodes/PortPolicyBadge'
import { PortSupplyStatus } from './nodes/PortSupplyStatus'
import { boundaryMode } from './useEndpointSharedMode'
import styles from './EndpointNode.module.css'

/** Render grouped endpoint rows, identity badges and persistent port anchors.
 * @param props - Endpoint identity, ports and authoritative display context.
 * @param props.id - Persistent node identity.
 * @param props.data - Resource ports and current verified results.
 * @param props.supply - Whether the node supplies resources.
 * @param props.ports - Grouped endpoint ports in first-appearance category order.
 * @param props.policies - Live network configuration port policies.
 * @param props.units - Active unit environment for display conversion.
 * @param props.displayMode - Current document display mode.
 * @param props.categories - User-defined resource category definitions.
 * @param props.overrides - Per-resource unit overrides.
 * @param props.entries - Registered resource display names.
 * @returns The single-column resource region with independent quantities and handles.
 */
export function EndpointPortList({
  id,
  data,
  supply,
  ports,
  policies,
  units,
  displayMode,
  categories,
  overrides,
  entries,
}: {
  id: string
  data: SourceNodeData | TargetNodeData
  supply: boolean
  ports: EndpointPort[]
  policies: Record<string, NetworkPortConfiguration>
  units: UnitSystem
  displayMode: NodeDisplayMode
  categories: Record<string, ResourceCategoryDef>
  overrides: Record<string, UnitOverride>
  entries: Record<string, ResourceEntry>
}) {
  return (
    <NodeResourceLayout columns="single">
      <ul className={styles.ports}>
        {ports.map((port, index) => {
          const portId = portIdentity(port)
          const configuration = policies[portKey(id, portId)]
          const category = resolveCategoryDef(port.category, categories, overrides)
          const expression =
            port.displayUnit ?? port.unit ?? defaultResourceUnit(port.category, port.id)
          const suffix = buildUnitSuffix(
            expression,
            (configuration?.semantics.kind ?? 'flow') === 'flow' ? 'rate_per_sec' : undefined,
            units,
          )
          const quantityUnit = units.expression(expression).toString()
          const name = entries[buildResourceId(port.category, port.id)]?.displayName || port.id
          const previous = ports[index - 1]
          const startsCategory = previous !== undefined && previous.category !== port.category
          const boundary = configuration?.boundary
          return (
            <Fragment key={portId}>
              {(index === 0 || startsCategory) && (
                <NodeCategoryHeading
                  label={categoryDisplayName(category.id, category.displayName)}
                  color={category.themeColor}
                  separated={startsCategory}
                  className={styles.categoryHeading}
                />
              )}
              <EndpointResourceRow
                key={`${portId}:${boundaryMode(boundary)}`}
                nodeId={id}
                portId={portId}
                name={name}
                boundary={boundary}
                editableFlow={(configuration?.semantics.kind ?? 'flow') === 'flow'}
                actual={data.actual_amounts?.[portId]}
                units={units}
                expression={expression}
                suffix={suffix}
                target={!supply}
                mode={displayMode}
                color={category.themeColor}
                identity={
                  <NodeResourceIdentity name={name} title={`${name} (${port.id})`}>
                    <PortSupplyStatus
                      name={name}
                      policy={configuration}
                      formatAmount={amount =>
                        `${formatOpExRate(units.fromRate(amount, expression, 'rate_per_sec'))} ${suffix}`
                      }
                    />
                  </NodeResourceIdentity>
                }
                policy={
                  <PortPolicyBadge
                    presentation={displayMode === 'detailed' ? 'detailed' : 'summary'}
                    policy={configuration}
                    formatAmount={amount =>
                      `${formatOpExRate(units.fromRate(amount, expression, 'rate_per_sec'))} ${suffix}`
                    }
                    formatQuantity={amount =>
                      `${formatOpExRate(amount / units.registry.normalize(expression).scale)} ${quantityUnit}`
                    }
                  />
                }
                port={
                  port.routing_mode === 'global' ? (
                    <GlobalPortIcon portId={portId} direction={supply ? 'output' : 'input'} />
                  ) : (
                    <Handle
                      id={portId}
                      type={supply ? 'source' : 'target'}
                      position={supply ? Position.Right : Position.Left}
                      className={styles.handle}
                      style={{ [supply ? 'right' : 'left']: '-5px' }}
                    />
                  )
                }
              />
            </Fragment>
          )
        })}
      </ul>
    </NodeResourceLayout>
  )
}
