import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { GraphPort } from './graphPorts'
import type { NetworkConfiguration } from './networkConfig'
import { portKey } from '@/common/utils/portAddress'

/** Check whether an input consumes a positive flow under its draft port policy.
 * @param port - Resolved port on a recipe node.
 * @param policies - Draft port policies by persistent address.
 * @returns Whether this port belongs in the recipe input supply section.
 */
export function isConsumableFlowInput(port: GraphPort, policies: NetworkConfiguration['ports']) {
  return (
    port.direction === 'input' &&
    port.port.amount > 0 &&
    port.port.consumable !== false &&
    port.port.probability !== 0 &&
    (policies[portKey(port.nodeId, port.portId)]?.semantics.kind ?? 'flow') === 'flow'
  )
}

/**
 * Explicitly mark eligible unconnected recipe inputs as unlimited external supply.
 * @param ports - Final compiled port descriptions.
 * @param nodes - Nodes used to identify recipes only.
 * @param edges - Existing edges, including invalid connections pending repair.
 * @param configuration - Current document policies, preserved immutably.
 * @returns A fresh configuration with only eligible closed flow inputs supplied.
 */
export function supplyUnconnectedInputs(
  ports: readonly GraphPort[],
  nodes: readonly Node[],
  edges: readonly Edge[],
  configuration: NetworkConfiguration,
): NetworkConfiguration {
  const recipeIds = new Set(nodes.filter(node => node.type === 'recipeNode').map(node => node.id))
  const next = { ...configuration, ports: { ...configuration.ports } }
  for (const port of ports) {
    if (
      !recipeIds.has(port.nodeId) ||
      port.port.routing_mode === 'global' ||
      !isConsumableFlowInput(port, configuration.ports)
    )
      continue
    const key = portKey(port.nodeId, port.portId)
    const current = configuration.ports[key]
    if (current?.boundary) continue
    const connected = edges.some(
      edge =>
        (edge.source === port.nodeId && edge.sourceHandle === port.portId) ||
        (edge.target === port.nodeId && edge.targetHandle === port.portId),
    )
    if (connected) continue
    next.ports[key] = {
      ...(current ?? {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'flow' as const },
      }),
      boundary: { kind: 'source', capacity: null },
    }
  }
  return next
}
