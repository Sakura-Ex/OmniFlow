import type { Edge, Node } from 'reactflow'
import { portKey } from '@/common/utils/portAddress'

/** Located evidence may name nodes, specific ports, or broken physical edges. */
export interface ProblemLocation {
  nodeIds: string[]
  portKeys: string[]
  edgeIds: string[]
}

/** Resolve only the supplied evidence against the current document.
 * @param nodes - Current canvas node identities.
 * @param edges - Current physical edges, including repairable invalid connections.
 * @param evidence - Explicit diagnostic locations; no reachability is inferred.
 * @returns Existing nodes and edges to highlight without changing selection.
 */
export function resolveProblemLocation(
  nodes: Node[],
  edges: Edge[],
  evidence: Partial<ProblemLocation>,
): ProblemLocation {
  const existing = new Set(nodes.map(node => node.id))
  const nodeIds = new Set((evidence.nodeIds ?? []).filter(id => existing.has(id)))
  const ports = new Set<string>()
  for (const key of evidence.portKeys ?? []) {
    try {
      const address: unknown = JSON.parse(key)
      if (!Array.isArray(address) || address.length !== 2) continue
      const nodeId: unknown = address[0]
      const handleId: unknown = address[1]
      if (typeof nodeId === 'string' && typeof handleId === 'string' && existing.has(nodeId)) {
        ports.add(portKey(nodeId, handleId))
        nodeIds.add(nodeId)
      }
    } catch {
      /* An ordinary error path is not a persistent port address. */
    }
  }
  const explicitEdges = new Set(evidence.edgeIds ?? [])
  const edgeIds = edges
    .filter(
      edge =>
        explicitEdges.has(edge.id) ||
        ports.has(portKey(edge.source, edge.sourceHandle ?? '')) ||
        ports.has(portKey(edge.target, edge.targetHandle ?? '')),
    )
    .map(edge => {
      if (existing.has(edge.source)) nodeIds.add(edge.source)
      if (existing.has(edge.target)) nodeIds.add(edge.target)
      return edge.id
    })
  return { nodeIds: [...nodeIds].sort(), portKeys: [...ports].sort(), edgeIds: edgeIds.sort() }
}
