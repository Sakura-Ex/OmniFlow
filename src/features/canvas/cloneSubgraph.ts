import { mapGraphNodeData } from '@/common/utils/graphNode'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { portKey } from '@/common/utils/portAddress'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { generateId } from '@/common/utils/id'
import { normalizeGraph } from './graphDocument'

/**
 * Clone node, port and modifier identities and remap only internal edges.
 * @returns Copied nodes, internal edges and remapped recipes.
 * @param nodes - Canvas nodes.
 * @param edges - Canvas edges with persistent port handles.
 * @param offset - Position offset applied to copied nodes.
 */
export function cloneSubgraph(nodes: Node[], edges: Edge[], offset = 30) {
  const graph = normalizeGraph(
    structuredClone(nodes).map(node => mapGraphNodeData(node, stripCalculationResults)),
    structuredClone(edges),
  )
  const nodeIds = new Map(nodes.map(node => [node.id, generateId()]))
  const mappedNodes = graph.nodes.map(node => {
    const id = nodeIds.get(node.id)
    if (id === undefined) throw new Error(`Missing clone identity for node ${node.id}`)
    return { node, id }
  })
  const handleMaps = new Map<string, Map<string, string>>()
  const instanceMaps = new Map<string, Map<string, string>>()
  const nextNodes = mappedNodes.map(({ node, id }) => {
    const handles = new Map<string, string>()
    const instances = new Map<string, string>()
    handleMaps.set(node.id, handles)
    instanceMaps.set(node.id, instances)
    const copy = structuredClone(node)
    /**
     * Clone a port and record the identity needed to reconnect its edges.
     * @param port - Original port definition whose IDs will be remapped.
     * @returns Independent port copy with clone-specific identities.
     */
    const clonePort = <T extends { portId?: string; _uid?: string }>(port: T): T => {
      let portId = port.portId ? handles.get(port.portId) : undefined
      if (!portId) {
        portId = generateId()
        if (port.portId) handles.set(port.portId, portId)
      }
      return { ...port, portId, _uid: port._uid?.startsWith('utility-') ? port._uid : generateId() }
    }
    if (copy.type === 'splitterNode') {
      copy.data.input = clonePort(copy.data.input)
      copy.data.outputs = copy.data.outputs.map(clonePort)
    } else if (copy.type === 'recipeNode') {
      const data = copy.data
      data.base_inputs = data.base_inputs.map(clonePort)
      data.base_outputs = data.base_outputs.map(clonePort)
      data.base_utility_inputs = data.base_utility_inputs.map(clonePort)
      data.base_utility_outputs = data.base_utility_outputs.map(clonePort)
      data.inputs = data.inputs.map(clonePort)
      data.outputs = data.outputs.map(clonePort)
      data.active_modifiers = data.active_modifiers.map(inst => {
        const instance_id = generateId()
        instances.set(inst.instance_id, instance_id)
        return { ...inst, instance_id }
      })
      data.recipe_id = `${data.recipe_id}:${id}`
      copy.data = data
    } else {
      copy.data.ports = copy.data.ports.map(clonePort)
    }
    return {
      ...copy,
      id,
      position: { x: node.position.x + offset, y: node.position.y + offset },
      selected: true,
    }
  })
  /**
   * Resolve a cloned node's original handle to its new identity.
   * @param nodeId - Original endpoint node ID.
   * @param handle - Original handle address, if present.
   * @returns The remapped static or dynamic handle, or the original value if unmapped.
   */
  const remap = <T extends string | null | undefined>(nodeId: string, handle: T): string | T => {
    if (!handle) return handle
    const base = handleMaps.get(nodeId)?.get(handle)
    if (base) return base
    for (const [before, after] of instanceMaps.get(nodeId) ?? []) {
      if (handle.startsWith(`dynamic:${before}:`))
        return `dynamic:${after}:${handle.slice(`dynamic:${before}:`.length)}`
    }
    return handle
  }
  const nextEdges: Edge[] = []
  for (const edge of graph.edges) {
    const source = nodeIds.get(edge.source)
    const target = nodeIds.get(edge.target)
    if (source === undefined || target === undefined) continue
    nextEdges.push({
      ...edge,
      id: generateId(),
      source,
      target,
      sourceHandle: remap(edge.source, edge.sourceHandle),
      targetHandle: remap(edge.target, edge.targetHandle),
      selected: true,
    })
  }
  const portAddresses: Record<string, string> = {}
  for (const { node, id } of mappedNodes) {
    for (const port of node.type === 'recipeNode'
      ? [
          ...node.data.base_inputs,
          ...node.data.base_outputs,
          ...node.data.base_utility_inputs,
          ...node.data.base_utility_outputs,
        ]
      : node.type === 'splitterNode'
        ? [node.data.input, ...node.data.outputs]
        : node.data.ports) {
      if (port.portId)
        portAddresses[portKey(node.id, port.portId)] = portKey(id, remap(node.id, port.portId))
    }
  }
  return {
    nodeIds: Object.fromEntries(nodeIds),
    portAddresses,
    remapPort: remap,
    nodes: nextNodes,
    edges: nextEdges,
    recipes: Object.fromEntries(
      nextNodes.filter(n => n.type === 'recipeNode').map(n => [n.id, n.data]),
    ),
  }
}
