import type { GraphNode } from '@/common/types/graphNode'

/** Apply a shape-preserving data transformation while retaining each node's discriminant.
 * @param node - A supported graph node.
 * @param transform - Transformation valid for every supported payload.
 * @returns The same node kind with transformed data.
 */
export function mapGraphNodeData(
  node: GraphNode,
  transform: <T extends GraphNode['data']>(data: T) => T,
): GraphNode {
  switch (node.type) {
    case 'recipeNode':
      return { ...node, data: transform(node.data) }
    case 'sourceNode':
      return { ...node, data: transform(node.data) }
    case 'targetNode':
      return { ...node, data: transform(node.data) }
    case 'splitterNode':
      return { ...node, data: transform(node.data) }
  }
}
