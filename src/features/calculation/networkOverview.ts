import {
  NetworkConfigurationSchema,
  type NetworkPortConfiguration,
} from '@/common/schemas/network.schema'
import type { GraphPort } from './graphPorts'
import {
  inspectNetworkTopology,
  type TopologyInspectionInput,
  type TopologyIssue,
} from './networkTopology'
import { portKey } from '@/common/utils/portAddress'
import { resolveMachineLimits, type MachineLimits } from './machineLimits'
import { SplitterNodeDataSchema } from '@/common/schemas/splitter.schema'
import { stripCalculationResults } from '@/common/utils/calculationState'

/** Node-owned limits are shown once per network, separate from individual boundary ports. */
export type NetworkNodeLimits =
  | { nodeId: string; kind: 'machine'; values: MachineLimits }
  | {
      nodeId: string
      kind: 'splitter'
      capacity: number | null
      branches: { portId: string; ratio: number }[]
    }

/** A confirmed member retains its independent gross port and explicit boundary. */
export interface NetworkMember extends GraphPort {
  key: string
  nodeType: string
  policy: NetworkPortConfiguration
}

/** A node's limits paired with its first port in this network for unit presentation. */
export type NetworkMemberLimits = NetworkNodeLimits & { member: NetworkMember }

/** Organization affects presentation, never network identity. */
export interface NetworkGroupInput {
  id: string
  name: string
  nodeIds: readonly string[]
}

/** Structural group boundary; direction expresses production/consumption, not solved transport. */
interface NetworkGroupMembership {
  groupId: string | null
  name: string | null
  portKeys: string[]
  inputs: string[]
  outputs: string[]
  hasOutsideMembers: boolean
}

/** A current resource network with physical wires and independent configured assumptions. */
type ResourceNetworkOverview = (
  { routing: 'global'; scopeId: string; busId: string } | { routing: 'wired' }
) & {
  id: string
  resourceId: string
  members: NetworkMember[]
  nodeIds: string[]
  edgeIds: string[]
  groups: NetworkGroupMembership[]
  limits: NetworkMemberLimits[]
  issues: TopologyIssue[]
}

/** Inspection evidence remains document-wide even when the chosen network is healthy. */
export interface NetworkOverview {
  networks: ResourceNetworkOverview[]
  networkByPort: Map<string, ResourceNetworkOverview>
  issues: TopologyIssue[]
}

/** Build network details without a solver, preserving boundaries on their owning ports.
 * @param input - Current graph, final-port rules, environment and explicit assumptions.
 * @param groups - Optional document organization for cross-group membership summaries.
 * @returns Networks indexed by persistent port address, plus complete located diagnostics.
 */
export function inspectResourceNetworks(
  input: TopologyInspectionInput,
  groups: readonly NetworkGroupInput[] = [],
): NetworkOverview {
  const topology = inspectNetworkTopology(input)
  const nodeTypes = new Map(input.nodes.map(node => [node.id, node.type]))
  const limitsByNode = new Map<string, NetworkNodeLimits>()
  for (const node of input.nodes) {
    try {
      const recipe = input.recipes[node.id]
      if (node.type === 'recipeNode' && recipe) {
        const configured = input.configuration.machines[node.id]
        const policy =
          configured !== undefined
            ? NetworkConfigurationSchema.shape.machines.parse({ [node.id]: configured })[node.id]
            : undefined
        const values = resolveMachineLimits(node.id, recipe, policy)
        if (
          [values.installed, values.operatingUpper].some(
            value => value !== null && (!Number.isFinite(value) || value < 0),
          )
        )
          throw new Error('Invalid machine limit')
        limitsByNode.set(node.id, { nodeId: node.id, kind: 'machine', values })
      } else if (node.type === 'splitterNode') {
        const data = SplitterNodeDataSchema.parse(stripCalculationResults(node.data))
        limitsByNode.set(node.id, {
          nodeId: node.id,
          kind: 'splitter',
          capacity: data.capacity,
          branches: data.outputs.map(port => ({ portId: port.portId, ratio: port.ratio })),
        })
      }
    } catch (error) {
      topology.issues.push({
        kind: 'configuration',
        nodeId: node.id,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  for (const id of Object.keys(input.configuration.machines))
    if (nodeTypes.get(id) !== 'recipeNode')
      topology.issues.push({
        kind: 'configuration',
        nodeId: id,
        message: 'Configuration references missing machine',
      })
  const groupByNode = new Map(
    groups.flatMap(group => group.nodeIds.map(id => [id, group] as const)),
  )
  const edgesByNetwork = new Map<string, string[]>()
  for (const edge of topology.validEdges) {
    const id =
      edge.sourceHandle == null
        ? undefined
        : topology.netByPort.get(portKey(edge.source, edge.sourceHandle))
    if (id === undefined) throw new Error(`Validated edge has no source network: ${edge.id}`)
    const edges = edgesByNetwork.get(id) ?? []
    edges.push(edge.id)
    edgesByNetwork.set(id, edges)
  }
  const networks = topology.nets
    .map(net => {
      const members: NetworkMember[] = net.ports
        .map(port => {
          const key = portKey(port.nodeId, port.portId)
          const configured = input.configuration.ports[key]
          // Inspection excludes malformed policies; parsing also resolves omitted defaults.
          const policy = configured
            ? NetworkConfigurationSchema.shape.ports.valueType.parse(configured)
            : { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' as const } }
          const nodeType = nodeTypes.get(port.nodeId)
          if (nodeType === undefined)
            throw new Error(`Network member references missing node: ${key}`)
          return { ...port, key, nodeType, policy }
        })
        .sort((a, b) => a.key.localeCompare(b.key))
      const membership = new Map<string | null, NetworkGroupMembership>()
      const firstMemberByNode = new Map<string, NetworkMember>()
      for (const member of members) {
        if (!firstMemberByNode.has(member.nodeId)) firstMemberByNode.set(member.nodeId, member)
        const group = groupByNode.get(member.nodeId)
        const id = group?.id ?? null
        const summary = membership.get(id) ?? {
          groupId: id,
          name: group?.name ?? null,
          portKeys: [],
          inputs: [],
          outputs: [],
          hasOutsideMembers: false,
        }
        summary.portKeys.push(member.key)
        summary[member.direction === 'input' ? 'inputs' : 'outputs'].push(member.key)
        membership.set(id, summary)
      }
      for (const summary of membership.values())
        summary.hasOutsideMembers = summary.portKeys.length < members.length
      const nodeIds = [...firstMemberByNode.keys()].sort()
      const memberKeys = new Set(members.map(member => member.key))
      const edgeIds = (edgesByNetwork.get(net.id) ?? []).sort()
      const issues = topology.issues.filter(issue => {
        if (issue.portKey) return memberKeys.has(issue.portKey)
        if (issue.nodeId) return nodeIds.includes(issue.nodeId)
        if (issue.edgeId) {
          const edge = input.edges.find(edge => edge.id === issue.edgeId)
          return Boolean(
            edge &&
            (memberKeys.has(portKey(edge.source, edge.sourceHandle ?? '')) ||
              memberKeys.has(portKey(edge.target, edge.targetHandle ?? ''))),
          )
        }
        return true
      })
      return {
        id: net.id,
        resourceId: net.resourceId,
        ...(net.global
          ? { routing: 'global' as const, scopeId: net.scopeId, busId: net.busId }
          : { routing: 'wired' as const }),
        members,
        nodeIds,
        edgeIds,
        groups: [...membership.values()],
        limits: nodeIds.flatMap(id => {
          const limit = limitsByNode.get(id)
          const member = firstMemberByNode.get(id)
          return limit && member ? [{ ...limit, member }] : []
        }),
        issues,
      }
    })
    .sort((a, b) => a.id.localeCompare(b.id))
  return {
    networks,
    networkByPort: new Map(
      networks.flatMap(network => network.members.map(member => [member.key, network])),
    ),
    issues: topology.issues,
  }
}
