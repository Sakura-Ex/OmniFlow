import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { UnitSnapshot } from '@/common/types/units'
import {
  NetworkConfigurationSchema,
  type NetworkConfiguration,
} from '@/common/schemas/network.schema'
import { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit } from '@/common/units/defaults'
import { connectionIssue, graphPorts, type GraphPort } from './graphPorts'
import { portKey } from '@/common/utils/portAddress'

/** Located structural/configuration evidence, independent of solver feasibility. */
export interface TopologyIssue {
  kind: 'node' | 'edge' | 'configuration'
  message: string
  nodeId?: string
  edgeId?: string
  portKey?: string
}
/** Confirmed resource-network membership, including independent unconnected ports. */
interface PortNetwork {
  id: string
  resourceId: string
  global: boolean
  ports: GraphPort[]
}
/** Shared physical/global resolution consumed by both compilation and inspection. */
export interface PortNetworkTopology {
  netByPort: Map<string, string>
  nets: PortNetwork[]
  validEdges: Edge[]
  issues: TopologyIssue[]
}

/** Resolve exact network identities without requiring supply, delivery or a feasible LP.
 * @param ports - Final ports with unique persistent addresses.
 * @param edges - Physical edges, validated against current final ports.
 * @param configuration - Resolved per-port scope and bus declarations.
 * @returns Confirmed membership and invalid-edge evidence; callers choose strict or partial handling.
 */
export function resolvePortNetworks(
  ports: GraphPort[],
  edges: Edge[],
  configuration: NetworkConfiguration,
): PortNetworkTopology {
  const index = new Map(ports.map(port => [portKey(port.nodeId, port.portId), port]))
  if (index.size !== ports.length) throw new Error('Duplicate port identity')
  const parent = new Map(
    ports.map(port => {
      const key = portKey(port.nodeId, port.portId)
      return [key, key]
    }),
  )
  const find = (key: string): string => {
    let root = key
    while (parent.get(root) !== root) root = parent.get(root)!
    let current = key
    while (parent.get(current) !== root) {
      const next = parent.get(current)!
      parent.set(current, root)
      current = next
    }
    return root
  }
  const validEdges: Edge[] = [],
    issues: TopologyIssue[] = []
  for (const edge of [...edges].sort((a, b) => a.id.localeCompare(b.id))) {
    const problem = connectionIssue(edge, ports, index)
    if (problem) {
      issues.push({ kind: 'edge', edgeId: edge.id, message: `Edge ${edge.id}: ${problem}` })
      continue
    }
    const a = find(portKey(edge.source, edge.sourceHandle!)),
      b = find(portKey(edge.target, edge.targetHandle!))
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b)
    validEdges.push(edge)
  }
  const netByPort = new Map<string, string>(),
    networks = new Map<string, PortNetwork>()
  for (const port of ports) {
    const key = portKey(port.nodeId, port.portId),
      policy = configuration.ports[key]
    const global = port.port.routing_mode === 'global'
    const id = JSON.stringify(
      global
        ? ['global', policy?.scopeId ?? 'document', port.resourceId, policy?.busId ?? 'default']
        : ['wired', port.resourceId, find(key)],
    )
    netByPort.set(key, id)
    const net = networks.get(id) ?? { id, resourceId: port.resourceId, global, ports: [] }
    net.ports.push(port)
    networks.set(id, net)
  }
  return { netByPort, nets: [...networks.values()], validEdges, issues }
}

/** Inputs for structural inspection; solver/session state is intentionally absent. */
export interface TopologyInspectionInput {
  nodes: Node[]
  edges: Edge[]
  recipes: Record<string, RecipeNodeData>
  environment: UnitSnapshot
  configuration: NetworkConfiguration
}

/** Inspect resolvable parts of an unfinished graph and retain located errors.
 * @param input - Current document inputs, not an earlier calculation result.
 * @returns Structural networks and issues; an empty issue list is not a feasibility claim.
 */
export function inspectNetworkTopology(input: TopologyInspectionInput): PortNetworkTopology {
  const ports: GraphPort[] = [],
    issues: TopologyIssue[] = []
  let units: UnitSystem
  try {
    units = new UnitSystem(input.environment)
  } catch (error) {
    return {
      netByPort: new Map(),
      nets: [],
      validEdges: [],
      issues: [
        { kind: 'configuration', message: error instanceof Error ? error.message : String(error) },
      ],
    }
  }
  const counts = new Map<string, number>()
  for (const node of input.nodes) counts.set(node.id, (counts.get(node.id) ?? 0) + 1)
  for (const node of input.nodes) {
    try {
      if (counts.get(node.id)! > 1) throw new Error('Duplicate node identity')
      if (!['recipeNode', 'sourceNode', 'targetNode', 'splitterNode'].includes(node.type ?? ''))
        throw new Error('Unsupported node type')
      const resolved = graphPorts([node], input.recipes, input.environment, input.configuration)
      if (new Set(resolved.map(port => port.portId)).size !== resolved.length)
        throw new Error('Duplicate port identity')
      ports.push(...resolved)
    } catch (error) {
      issues.push({
        kind: 'node',
        nodeId: node.id,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const configuration: NetworkConfiguration = { version: 1, ports: {}, machines: {} }
  const excluded = new Set<string>()
  for (const [key, policy] of Object.entries(input.configuration.ports)) {
    const result = NetworkConfigurationSchema.shape.ports.safeParse({ [key]: policy })
    if (result.success) Object.assign(configuration.ports, result.data)
    else {
      excluded.add(key)
      issues.push({ kind: 'configuration', portKey: key, message: result.error.message })
    }
  }
  const topology = resolvePortNetworks(
    ports.filter(port => !excluded.has(portKey(port.nodeId, port.portId))),
    input.edges,
    configuration,
  )
  const dimensions = new Map<string, Map<string, GraphPort[]>>()
  for (const net of topology.nets) {
    const semantics = new Set(
      net.ports.map(
        port => configuration.ports[portKey(port.nodeId, port.portId)]?.semantics.kind ?? 'flow',
      ),
    )
    for (const port of net.ports) {
      const key = portKey(port.nodeId, port.portId)
      if (semantics.size > 1)
        issues.push({
          kind: 'configuration',
          nodeId: port.nodeId,
          portKey: key,
          message: 'Mixed mathematical semantics',
        })
      const expression = port.port.unit ?? defaultResourceUnit(port.port.category, port.port.id)
      const kind = configuration.ports[key]?.semantics.kind ?? 'flow'
      const dimension = units.registry.normalize(
        kind === 'flow'
          ? units.rateQuantity(1, expression, 'rate_per_sec', 1).unit.expression
          : expression,
      ).dimensions
      const signature = JSON.stringify(
        Object.entries(dimension).sort(([a], [b]) => a.localeCompare(b)),
      )
      const variants = dimensions.get(port.resourceId) ?? new Map<string, GraphPort[]>()
      const members = variants.get(signature) ?? []
      members.push(port)
      variants.set(signature, members)
      dimensions.set(port.resourceId, variants)
    }
  }
  for (const variants of dimensions.values())
    if (variants.size > 1) {
      for (const ports of variants.values())
        for (const port of ports)
          issues.push({
            kind: 'configuration',
            nodeId: port.nodeId,
            portKey: portKey(port.nodeId, port.portId),
            message: 'Incompatible resource units',
          })
    }
  for (const key of Object.keys(configuration.ports))
    if (!topology.netByPort.has(key))
      issues.push({
        kind: 'configuration',
        portKey: key,
        message: 'Configuration references missing port',
      })
  return { ...topology, issues: [...issues, ...topology.issues] }
}
