import type { EndpointPort } from '@/common/types/recipe'
import { defaultResourceUnit } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { portKey } from '@/common/utils/portAddress'
import { portIdentity } from '@/common/utils/ports'
import { useBoundaryBatchCommit } from '@/features/calculation/contexts/PlanningEditorContext'
import {
  changeEndpointBoundaryMode,
  type EndpointMode,
} from '@/features/calculation/endpointBoundary'
import type { Boundary, NetworkPortConfiguration } from '@/features/calculation/networkConfig'

/** Quick-selector aggregate; marker states are not selectable endpoint modes. */
export type EndpointSharedMode = EndpointMode | 'mixed' | 'advanced' | 'unset'

/** Map authoritative boundaries to the shared card control without changing their semantics.
 * @param boundary - Explicit port boundary, if configured.
 * @returns Quick mode or an explicit unconfigured/advanced marker.
 */
export function boundaryMode(boundary?: Boundary): EndpointMode | 'unset' | 'advanced' {
  if (!boundary) return 'unset'
  if (boundary.kind === 'source') return boundary.capacity === null ? 'unlimited' : 'limited'
  if (boundary.kind === 'delivery') return boundary.mode === 'at_least' ? 'demand' : boundary.mode
  return boundary.kind === 'spill' ? 'spill' : 'advanced'
}

/** Derive and commit one endpoint's shared quick mode from authoritative port policies.
 * @param props - Endpoint identity, grouped ports, live policies and unit context.
 * @param props.id - Persistent node identity used in policy keys.
 * @param props.ports - Grouped endpoint ports rendered by the card.
 * @param props.policies - Live network configuration port policies.
 * @param props.units - Active unit environment for fallback rate conversion.
 * @returns The aggregate selector state and a single-transaction mode-change handler.
 */
export function useEndpointSharedMode({
  id,
  ports,
  policies,
  units,
}: {
  id: string
  ports: EndpointPort[]
  policies: Record<string, NetworkPortConfiguration>
  units: UnitSystem
}): {
  sharedMode: EndpointSharedMode
  hasNonFlow: boolean
  changeMode: (mode: EndpointMode) => void
} {
  const commitBatch = useBoundaryBatchCommit()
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
  return { sharedMode, hasNonFlow, changeMode }
}
