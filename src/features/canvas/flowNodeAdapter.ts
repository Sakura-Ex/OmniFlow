import { applyNodeChanges, type NodeChange } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import { GraphNodeSchema } from '@/common/schemas/graphNode.schema'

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
