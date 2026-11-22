import type { Edge } from 'reactflow'
import type { NetworkConfiguration } from '../networkConfig'
import { resolvePortNetworks } from '../networkTopology'
import { stable } from './identity'
import type { CollectedPorts } from './ports'
import type { CompiledNet, CompiledPort } from './types'

/** Linked ports and deterministic pools, before boundary variables are assigned. */
export interface ResolvedNetworks {
  ports: CompiledPort[]
  nets: CompiledNet[]
}

/** Link collected ports, enforcing shared semantics, dimensions and splitter isolation.
 * @param collected - Final ports and node identities; no recipe is evaluated here.
 * @param edges - Physical graph connections.
 * @param configuration - Validated scope and bus policies.
 * @returns Detached linked ports and ordered network evidence.
 */
export function assembleNetworks(
  collected: Pick<CollectedPorts, 'ports' | 'nodesById'>,
  edges: Edge[],
  configuration: NetworkConfiguration,
): ResolvedNetworks {
  const topology = resolvePortNetworks(collected.ports, edges, configuration)
  const issue = topology.issues[0]
  if (issue) throw new Error(issue.message)
  const ports: CompiledPort[] = []
  const nets = new Map<string, CompiledNet>()
  const portsByNode = new Map<string, CompiledPort[]>()
  const dimensions = new Map<string, string>()
  for (const source of collected.ports) {
    const netId = topology.netByPort.get(source.key)
    if (netId === undefined) throw new Error(`Missing network for collected port: ${source.key}`)
    const port = { ...source, netId }
    ports.push(port)
    const nodePorts = portsByNode.get(port.nodeId) ?? []
    nodePorts.push(port)
    portsByNode.set(port.nodeId, nodePorts)
    const net = nets.get(port.netId) ?? {
      id: port.netId,
      resourceId: port.resourceId,
      ports: [],
      semantics: port.semantics,
    }
    if (net.semantics !== port.semantics)
      throw new Error(`Mixed mathematical semantics: ${port.key}`)
    const signature = stable(port.unit)
    if (dimensions.has(port.resourceId) && dimensions.get(port.resourceId) !== signature)
      throw new Error(`Incompatible units: ${port.key}`)
    dimensions.set(port.resourceId, signature)
    net.ports.push(port.key)
    nets.set(net.id, net)
  }
  for (const node of [...collected.nodesById.values()].filter(
    node => node.type === 'splitterNode',
  )) {
    const members = portsByNode.get(node.id)
    const input = members?.find(port => port.direction === 'input')
    if (!members || !input) throw new Error(`Splitter requires an input port: ${node.id}`)
    const outputNets = members.filter(port => port.direction === 'output').map(port => port.netId)
    if (outputNets.includes(input.netId))
      throw new Error(`Splitter input and output cannot share a Net: ${node.id}`)
    if (new Set(outputNets).size !== outputNets.length)
      throw new Error(`Splitter outputs cannot merge into one Net: ${node.id}`)
  }
  return { ports, nets: [...nets.values()] }
}
