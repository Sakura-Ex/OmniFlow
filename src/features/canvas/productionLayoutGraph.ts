import { stronglyConnectedComponents } from '@/common/utils/stronglyConnectedComponents'
import type { Edge, Node } from 'reactflow'
import type { MeasuredDimensions } from './measuredGeometry'

/** Selected graph node with sizes checked by layout validation. */
type MeasuredNode = Node & MeasuredDimensions

/** A selected wire and its resolved upstream node. */
interface IncomingWire {
  source: MeasuredNode
  edge: Edge
}

/** Node and incoming wires that contribute to its placement. */
export interface ProductionLayoutMember {
  node: MeasuredNode
  incoming: IncomingWire[]
  occurrences: { node: MeasuredNode; index: number }[]
}

/** Members of a cycle or singleton sharing one production rank. */
interface RankedComponent {
  members: [ProductionLayoutMember, ...ProductionLayoutMember[]]
  rank: number
}

/** Shared state for one component during topological ranking. */
interface RankState {
  successors: Set<RankState>
  indegree: number
  rank: number
}

/** Selected graph vertex before placement. */
interface Vertex {
  member: ProductionLayoutMember
  outgoing: Set<Vertex>
  component: RankState
}

/** Condense cycles and assign each selected component its longest upstream rank.
 * @param selected - Selected nodes in document order.
 * @param edges - Document wires in their original order.
 * @returns Components in traversal order with all selected incoming wires for placement.
 */
export function rankProductionGraph(
  selected: readonly MeasuredNode[],
  edges: readonly Edge[],
): RankedComponent[] {
  const byId = new Map<string, Vertex>()
  for (const [index, node] of selected.entries()) {
    const occurrence = { node, index }
    const vertex = byId.get(node.id)
    if (vertex) {
      // A repeated ID uses the last node for ranking and the first insertion order.
      vertex.member.node = node
      vertex.member.occurrences.push(occurrence)
    } else {
      byId.set(node.id, {
        member: { node, incoming: [], occurrences: [occurrence] },
        outgoing: new Set(),
        component: { successors: new Set(), indegree: 0, rank: 0 },
      })
    }
  }
  const wires: { source: Vertex; target: Vertex }[] = []
  edges.forEach(edge => {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    if (!source || !target) return
    source.outgoing.add(target)
    target.member.incoming.push({ source: source.member.node, edge })
    wires.push({ source, target })
  })

  const outgoing = new Map([...byId.values()].map(vertex => [vertex, vertex.outgoing]))
  const components = stronglyConnectedComponents(outgoing).map(members => {
    // Use the first member's state for the entire component before linking successors.
    const component = members[0].component
    for (const member of members) member.component = component
    return { members, component }
  })
  for (const wire of wires) {
    const source = wire.source.component
    const target = wire.target.component
    if (source === target || source.successors.has(target)) continue
    source.successors.add(target)
    target.indegree++
  }

  const queue = components.flatMap(({ component }) => (component.indegree === 0 ? [component] : []))
  for (const source of queue) {
    for (const target of source.successors) {
      target.rank = Math.max(target.rank, source.rank + 1)
      if (--target.indegree === 0) queue.push(target)
    }
  }
  return components.map(({ members: [first, ...rest], component }) => ({
    members: [first.member, ...rest.map(vertex => vertex.member)],
    rank: component.rank,
  }))
}
