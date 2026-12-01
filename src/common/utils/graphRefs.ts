import type { RefObject } from 'react'
import type { Edge } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'

/** Graph arrays published together by the canvas owner. */
type Graph = { nodes: GraphNode[]; edges: Edge[] }

/** Imperative access to the current graph for command handlers. */
type GraphRefs = { nodesRef: RefObject<Graph['nodes']>; edgesRef: RefObject<Graph['edges']> }

/** Synchronize command refs after a successful controlled graph write.
 * @param refs - The caller's command refs.
 * @param refs.nodesRef - Reference to current nodes.
 * @param refs.edgesRef - Reference to current edges.
 * @param graph - The graph supplied to standalone controlled setters.
 * @param syncGraphRefsFromStore - Optional owner action that reads the graph actually published.
 */
export function publishGraphRefs(
  { nodesRef, edgesRef }: GraphRefs,
  graph: Graph,
  syncGraphRefsFromStore?: () => void,
): void {
  if (syncGraphRefsFromStore) {
    syncGraphRefsFromStore()
    return
  }
  nodesRef.current = graph.nodes
  edgesRef.current = graph.edges
}
