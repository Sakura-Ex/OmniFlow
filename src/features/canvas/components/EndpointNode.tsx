import { useLayoutEffect, useMemo } from 'react'
import { useUpdateNodeInternals } from 'reactflow'
import { classNames } from '@/common/components/classNames'
import { t, useTranslation } from '@/common/i18n'
import type { SourceNodeData, TargetNodeData } from '@/common/types/recipe'
import { UnitSystem } from '@/common/units/UnitSystem'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { normalizeEndpointPorts } from '@/features/recipe/recipe.endpointNorm'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { groupPortsByCategory } from '../groupPortsByCategory'
import { resourceGeometrySignature } from '../nodeGeometry'
import { EndpointModeControl } from './EndpointModeControl'
import { EndpointNodeDetails } from './EndpointNodeDetails'
import { EndpointPortList } from './EndpointPortList'
import { NodeFrame, NodeHeader } from './nodes/NodeFrame'
import { useEndpointSharedMode } from './useEndpointSharedMode'
import styles from './EndpointNode.module.css'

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
  const policies = useCanvasStore(state => state.networkConfiguration.ports)
  const environment = useSettingsStore(state => state.units)
  const categories = useGlobalResourceTable(state => state.categories)
  const overrides = useGlobalResourceTable(state => state.overrides)
  const entries = useGlobalResourceTable(state => state.entries)
  const units = useMemo(() => new UnitSystem(environment), [environment])
  const supply = role === 'source'
  const ports = groupPortsByCategory(normalizeEndpointPorts(data))
  const { sharedMode, hasNonFlow, changeMode } = useEndpointSharedMode({
    id,
    ports,
    policies,
    units,
  })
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
      <EndpointPortList
        id={id}
        data={data}
        supply={supply}
        ports={ports}
        policies={policies}
        units={units}
        displayMode={displayMode}
        categories={categories}
        overrides={overrides}
        entries={entries}
      />
    </NodeFrame>
  )
}
