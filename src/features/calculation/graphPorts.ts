import type { Edge, Connection } from 'reactflow'
import { type GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData, EndpointPort } from '@/common/types/recipe'
import type { Resource, NormalizedResource } from '@/common/types/resource'
import type { UnitSnapshot } from '@/common/types/units'
import { portIdentity } from '@/common/utils/ports'
import { buildResourceId } from '@/common/utils/resourceId'
import { runModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { identifyPorts } from '@/common/utils/ports'
import { UnitEnvironment } from '@/common/units/UnitSystem'
import { defaultResourceUnit, DEFAULT_UNIT_ENVIRONMENT } from '@/common/units/defaults'
import { splitterPorts } from './splitter'
import type { NetworkConfiguration } from './networkConfig'
import { portKey } from '@/common/utils/portAddress'
import { compareCodeUnits } from '@/common/utils/compareCodeUnits'

/** A port address always includes direction and persistent identity. */
export interface GraphPort {
  nodeId: string
  portId: string
  direction: 'input' | 'output'
  resourceId: string
  port: Resource | EndpointPort | NormalizedResource
}

/**
 * Index final recipe ports and endpoint ports without aggregating resources.
 * @returns Final independent graph ports, checked for compatible resource quantities.
 * @param nodes - Canvas nodes.
 * @param recipes - Authoritative recipes keyed by node identity.
 * @param environment - Raw unit snapshot or the enclosing operation's validated environment.
 * @param configuration - Optional mathematical semantics for current document ports.
 */
export function graphPorts(
  nodes: Node[],
  recipes: Record<string, RecipeNodeData>,
  environment: UnitSnapshot | UnitEnvironment = DEFAULT_UNIT_ENVIRONMENT,
  configuration?: NetworkConfiguration,
): GraphPort[] {
  const unitEnvironment = UnitEnvironment.from(environment)
  const { units } = unitEnvironment
  const ports = nodes.flatMap((node): GraphPort[] => {
    switch (node.type) {
      case 'splitterNode':
        return splitterPorts(node.id, node.data)
      case 'recipeNode': {
        const data = recipes[node.id]
        if (!data) throw new Error(`Missing recipe: ${node.id}`)
        const payload = runModifierPipeline(data, unitEnvironment)
        return payload.final_ports.map(({ port, direction }) => ({
          nodeId: node.id,
          portId: portIdentity(port),
          direction,
          resourceId: buildResourceId(port.category, port.id),
          port,
        }))
      }
      case 'sourceNode':
      case 'targetNode':
        return identifyPorts<EndpointPort>(node.data.ports ?? [], 'endpoint').map(port => ({
          nodeId: node.id,
          portId: portIdentity(port),
          direction: node.type === 'sourceNode' ? 'output' : 'input',
          resourceId: buildResourceId(port.category, port.id),
          port,
        }))
    }
  })
  const dimensions = new Map<string, string>()
  for (const p of ports) {
    const expression = p.port.unit ?? defaultResourceUnit(p.port.category, p.port.id)
    const semantics = configuration?.ports[portKey(p.nodeId, p.portId)]?.semantics.kind ?? 'flow'
    const rateUnit =
      semantics === 'flow'
        ? units.rateQuantity(1, expression, 'rate_per_sec', 1).unit
        : units.expression(expression)
    const rateDimensions = rateUnit.dimensions
    const signature = JSON.stringify(
      Object.entries(rateDimensions)
        .filter(([, e]) => e)
        .sort(([a], [b]) => compareCodeUnits(a, b)),
    )
    if (dimensions.has(p.resourceId) && dimensions.get(p.resourceId) !== signature)
      throw new Error(`Incompatible units at ${p.nodeId}/${p.portId} for ${p.resourceId}`)
    dimensions.set(p.resourceId, signature)
  }
  return ports
}

/**
 * Resolve handles by identity, then compare resource identity and routing.
 * @returns The resolved port pair or a located issue message.
 * @param connection - Proposed or existing edge endpoints.
 * @param ports - Independent ports to inspect.
 * @param index - Optional prevalidated node/port index for large graph compilation.
 */
export function resolveConnection(
  connection: Connection | Edge,
  ports: GraphPort[],
  index?: ReadonlyMap<string, GraphPort>,
): { source: GraphPort; target: GraphPort } | string {
  const source = index
    ? connection.source != null && connection.sourceHandle != null
      ? index.get(portKey(connection.source, connection.sourceHandle))
      : undefined
    : ports.find(
        p =>
          p.nodeId === connection.source &&
          p.portId === connection.sourceHandle &&
          p.direction === 'output',
      )
  const target = index
    ? connection.target != null && connection.targetHandle != null
      ? index.get(portKey(connection.target, connection.targetHandle))
      : undefined
    : ports.find(
        p =>
          p.nodeId === connection.target &&
          p.portId === connection.targetHandle &&
          p.direction === 'input',
      )
  if (!source || source.direction !== 'output')
    return `Missing output port: ${String(connection.source)}/${String(connection.sourceHandle)}`
  if (!target || target.direction !== 'input')
    return `Missing input port: ${String(connection.target)}/${String(connection.targetHandle)}`
  if (source.resourceId !== target.resourceId)
    return `Incompatible resources: ${source.resourceId} / ${target.resourceId}`
  if (source.port.routing_mode === 'global' || target.port.routing_mode === 'global')
    return 'Global ports cannot have physical edges'
  return { source, target }
}

/** Report why a proposed or existing edge cannot be connected.
 * @param connection - Edge endpoints to validate.
 * @param ports - Independent ports to inspect.
 * @param index - Optional prevalidated port index.
 * @returns A located issue message, or null for a valid connection.
 */
export function connectionIssue(
  connection: Connection | Edge,
  ports: GraphPort[],
  index?: ReadonlyMap<string, GraphPort>,
): string | null {
  const result = resolveConnection(connection, ports, index)
  return typeof result === 'string' ? result : null
}
