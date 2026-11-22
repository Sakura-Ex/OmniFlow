import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { t, useTranslation } from '@/common/i18n'
import { Fragment, useLayoutEffect, useMemo } from 'react'
import { EndpointModeControl } from './EndpointModeControl'
import { EndpointNodeDetails } from './EndpointNodeDetails'
import { Handle, Position, useUpdateNodeInternals } from 'reactflow'
import type { SourceNodeData, TargetNodeData } from '@/common/types/recipe'
import { useBoundaryBatchCommit } from '@/features/calculation/contexts/PlanningEditorContext'
import {
  changeEndpointBoundaryMode,
  type EndpointMode,
} from '@/features/calculation/endpointBoundary'
import type { Boundary } from '@/features/calculation/networkConfig'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { normalizeEndpointPorts, resolveCategoryDef } from '@/features/recipe/recipe.endpointNorm'
import { portKey } from '@/common/utils/portAddress'
import { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit } from '@/common/units/defaults'
import { portIdentity } from '@/common/utils/ports'
import { formatOpExRate } from '@/common/utils/format'
import { buildResourceId } from '@/common/utils/resourceId'
import { buildUnitSuffix } from '@/features/resource-registry/registry.units'
import { classNames } from '@/common/components/classNames'
import { EndpointResourceRow } from './EndpointResourceRow'
import styles from './EndpointNode.module.css'
import { groupPortsByCategory } from '../groupPortsByCategory'
import { resourceGeometrySignature } from '../nodeGeometry'
import { GlobalPortIcon } from './nodes/GlobalPortIcon'
import { PortPolicyBadge } from './PortPolicyBadge'
import { PortSupplyStatus } from './nodes/PortSupplyStatus'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { NodeFrame, NodeHeader, NodeResourceLayout } from './nodes/NodeFrame'
import { NodeCategoryHeading, NodeResourceIdentity } from './NodeResource'

/** Map authoritative boundaries to the shared card control without changing their semantics.
 * @param boundary - Explicit port boundary, if configured.
 * @returns Quick mode or an explicit unconfigured/advanced marker.
 */
function boundaryMode(boundary?: Boundary): EndpointMode | 'unset' | 'advanced' {
  if (!boundary) return 'unset'
  if (boundary.kind === 'source') return boundary.capacity === null ? 'unlimited' : 'limited'
  if (boundary.kind === 'delivery') return boundary.mode === 'at_least' ? 'demand' : boundary.mode
  return boundary.kind === 'spill' ? 'spill' : 'advanced'
}

/**
 * Compact grouped source/sink rows with one explicit shared-mode selector.
 * @param props - Endpoint card props.
 * @param props.id - Persistent node identity.
 * @param props.data - Resource ports and current verified results.
 * @param props.role - Supply or demand role.
 * @returns A compact endpoint card retaining independent port quantities and handles.
 */
export function EndpointNode({
  id,
  data,
  role,
}: {
  id: string
  data: SourceNodeData | TargetNodeData
  role: 'source' | 'target'
}) {
  useTranslation()
  const displayMode = useNodeDisplayStore(state => state.mode)
  const commitBatch = useBoundaryBatchCommit()
  const policies = useCanvasStore(state => state.networkConfiguration.ports)
  const environment = useSettingsStore(state => state.units)
  const categories = useGlobalResourceTable(state => state.categories)
  const overrides = useGlobalResourceTable(state => state.overrides)
  const entries = useGlobalResourceTable(state => state.entries)
  const units = useMemo(() => new UnitSystem(environment), [environment])
  const supply = role === 'source'
  const ports = groupPortsByCategory(normalizeEndpointPorts(data))
  const modes = ports.map(port => boundaryMode(policies[portKey(id, portIdentity(port))]?.boundary))
  const hasNonFlow = ports.some(
    port => (policies[portKey(id, portIdentity(port))]?.semantics.kind ?? 'flow') !== 'flow',
  )
  const firstMode = modes[0]
  const sharedMode = hasNonFlow
    ? 'advanced'
    : firstMode === undefined
      ? 'unset'
      : modes.every(mode => mode === firstMode)
        ? firstMode
        : 'mixed'
  /**
   * Rebuild compatible flow boundaries for the selected endpoint mode.
   * @param mode - New endpoint mode to commit through the shared policy converter.
   */
  const changeMode = (mode: EndpointMode) => {
    if (hasNonFlow) return
    const boundaries: Record<string, Boundary> = {}
    for (const port of ports) {
      const portId = portIdentity(port)
      const previous = policies[portKey(id, portId)]?.boundary
      const fallback = units.toRate(
        port.amount,
        port.unit ?? defaultResourceUnit(port.category, port.id),
        'rate_per_sec',
        1,
      )
      boundaries[portId] = changeEndpointBoundaryMode(previous, mode, fallback)
    }
    commitBatch(id, boundaries)
  }
  const updateNodeInternals = useUpdateNodeInternals()
  const handleSignature = resourceGeometrySignature([ports])
  useLayoutEffect(() => {
    updateNodeInternals(id)
  }, [id, role, handleSignature, updateNodeInternals])
  return (
    <NodeFrame
      className={classNames(styles.card, supply ? styles.supply : styles.demand)}
      mode={displayMode}
    >
      <NodeHeader
        title={supply ? t('canvas.source') : t('canvas.target')}
        controls={
          <EndpointModeControl
            supply={supply}
            sharedMode={sharedMode}
            hasNonFlow={hasNonFlow}
            hasPorts={ports.length > 0}
            onChange={changeMode}
          />
        }
        actions={
          <EndpointNodeDetails
            id={id}
            role={role}
            data={data}
            ports={ports}
            policies={policies}
            units={units}
            entries={entries}
          />
        }
      />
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
            const name = entries[buildResourceId(port.category, port.id)]?.displayName || port.id
            const startsCategory = index > 0 && ports[index - 1].category !== port.category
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
                        `${formatOpExRate(amount / units.registry.normalize(expression).scale)} ${units.expression(expression).toString()}`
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
    </NodeFrame>
  )
}
