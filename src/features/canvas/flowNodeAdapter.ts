import { applyNodeChanges, type NodeChange } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import { GraphNodeSchema } from '@/common/schemas/graphNode.schema'

// Position batches preserve node order, identity keys and payloads. Keep their
// common input available to consumers that only read those fields.
const geometrySources = new WeakMap<GraphNode[], GraphNode[]>()
/** Fields emitted by React Flow when node positions change. */
type PositionPatch = Partial<Pick<GraphNode, 'position' | 'positionAbsolute' | 'dragging'>>

/** Return stable node inputs for consumers that do not read geometry.
 * @param state - Current canvas nodes, including live renderer geometry.
 * @param state.nodes - Current renderer nodes.
 * @returns Nodes with the same IDs, types, payloads, selection and order.
 */
export function selectNonGeometryNodes(state: { nodes: GraphNode[] }): GraphNode[] {
  return geometrySources.get(state.nodes) ?? state.nodes
}

/** Apply a position-only renderer batch without inspecting or reprojecting payloads.
 * @param changes - Renderer change batch.
 * @param nodes - Current graph.
 * @returns Updated nodes, or undefined if the general adapter is needed.
 */
export function applyGraphPositionChanges(changes: NodeChange[], nodes: GraphNode[]) {
  if (changes.length === 0) return nodes
  const positions = new Map<string, PositionPatch>()
  for (const change of changes) {
    if (change.type !== 'position') return undefined
    const position = positions.get(change.id) ?? {}
    if (change.position !== undefined) position.position = change.position
    if (change.positionAbsolute !== undefined) position.positionAbsolute = change.positionAbsolute
    if (change.dragging !== undefined) position.dragging = change.dragging
    positions.set(change.id, position)
  }
  let next: GraphNode[] | undefined
  for (const [index, node] of nodes.entries()) {
    const change = positions.get(node.id)
    if (!change) continue
    if (node.expandParent) return undefined
    if (
      (change.position === undefined || change.position === node.position) &&
      (change.positionAbsolute === undefined ||
        change.positionAbsolute === node.positionAbsolute) &&
      (change.dragging === undefined || change.dragging === node.dragging)
    )
      continue
    next ??= nodes.slice()
    next[index] = { ...node, ...change }
  }
  if (!next) return nodes
  geometrySources.set(next, geometrySources.get(nodes) ?? nodes)
  return next
}

/** React Flow may insert arbitrary nodes; additions cross the same schema boundary as imports.
 * @param changes - Renderer edits, including potentially untrusted additions.
 * @param nodes - Current typed graph.
 * @returns Updated typed nodes, retaining payload identity for geometry-only changes.
 */
export function applyGraphNodeChanges(changes: NodeChange[], nodes: GraphNode[]): GraphNode[] {
  const existing = new Map(nodes.map(node => [node.id, node]))
  return applyNodeChanges<unknown>(changes, nodes).map(node => {
    const previous = existing.get(node.id)
    if (node === previous) return previous
    if (!previous || previous.type !== node.type || previous.data !== node.data)
      return GraphNodeSchema.parse(node)
    const { type: _type, data: _data, ...layout } = node
    void _type
    void _data
    return { ...previous, ...layout }
  })
}
