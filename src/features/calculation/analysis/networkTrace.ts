import type { PortNetworkTopology } from '../networkTopology'

/** Supported structural selection operations. */
export type NetworkTraceMode =
  'upstream' | 'downstream' | 'directUpstream' | 'directDownstream' | 'connected' | 'between'

/** Explicit endpoints keep between-node tracing independent of selection order. */
export interface NetworkTraceQuery {
  mode: NetworkTraceMode
  seeds: string[]
  includeGlobalBus?: boolean
  start?: string
  end?: string
}

/** Stable selection preview with an explicit unreachable result. */
export interface NetworkTraceResult {
  nodeIds: string[]
  edgeIds: string[]
  hasPath: boolean
}

/** Port direction followed from the current node. */
type Direction = 'input' | 'output' | 'both'

/** Confirmed network object shared by its member ports. */
type PortNetwork = PortNetworkTopology['nets'][number]

/** Trace confirmed relations; bus membership is indexed without materializing producer/consumer pairs.
 * @param topology - Current inspected topology, whose issues remain available to the caller.
 * @param query - Direction, seed identities and explicit optional bus expansion.
 * @returns Selection preview only; never mutates graph, selection or calculation state.
 */
export function traceNetwork(
  topology: PortNetworkTopology,
  query: NetworkTraceQuery,
): NetworkTraceResult {
  const outgoing = new Map<string, Set<string>>(),
    incoming = new Map<string, Set<string>>()
  const append = <T>(index: Map<string, Set<T>>, key: string, value: T) => {
    const values = index.get(key) ?? new Set<T>()
    values.add(value)
    index.set(key, values)
  }
  for (const edge of topology.validEdges) {
    append(outgoing, edge.source, edge.target)
    append(incoming, edge.target, edge.source)
  }
  const buses = query.includeGlobalBus ? topology.nets.filter(net => net.global) : []
  const inputBuses = new Map<string, Set<PortNetwork>>(),
    outputBuses = new Map<string, Set<PortNetwork>>()
  for (const bus of buses) {
    for (const port of bus.ports) {
      const index = port.direction === 'input' ? inputBuses : outputBuses
      append(index, port.nodeId, bus)
    }
  }
  const walk = (seeds: string[], direction: Direction, direct = false) => {
    const visited = new Set(seeds),
      queue = [...visited],
      visitedBuses = new Set<PortNetwork>()
    const add = (id: string) => {
      if (!visited.has(id)) {
        visited.add(id)
        queue.push(id)
      }
    }
    // Recursive walks also visit nodes appended while processing neighbors.
    const nodesToVisit = direct ? [...queue] : queue
    for (const node of nodesToVisit) {
      if (direction !== 'input') outgoing.get(node)?.forEach(add)
      if (direction !== 'output') incoming.get(node)?.forEach(add)
      const memberships = new Set([
        ...(direction !== 'input' ? (outputBuses.get(node) ?? []) : []),
        ...(direction !== 'output' ? (inputBuses.get(node) ?? []) : []),
      ])
      for (const bus of memberships) {
        if (visitedBuses.has(bus)) continue
        visitedBuses.add(bus)
        for (const port of bus.ports) {
          if (direction === 'both' || port.direction !== direction) add(port.nodeId)
        }
      }
    }
    return visited
  }
  let selected: Set<string>
  if (query.mode === 'between') {
    if (!query.start || !query.end) throw new Error('Both trace endpoints are required')
    const forward = walk([query.start], 'output')
    if (!forward.has(query.end)) return { nodeIds: [], edgeIds: [], hasPath: false }
    const reverse = walk([query.end], 'input')
    selected = new Set([...forward].filter(node => reverse.has(node)))
  } else {
    const direction =
      query.mode === 'connected'
        ? 'both'
        : query.mode === 'upstream' || query.mode === 'directUpstream'
          ? 'input'
          : 'output'
    selected = walk(query.seeds, direction, query.mode.startsWith('direct'))
  }
  const seeds = new Set(query.seeds)
  const edgeIds = topology.validEdges
    .filter(edge => {
      if (!selected.has(edge.source) || !selected.has(edge.target)) return false
      if (query.mode === 'directUpstream') return seeds.has(edge.target)
      if (query.mode === 'directDownstream') return seeds.has(edge.source)
      return true
    })
    .map(edge => edge.id)
    .sort()
  return { nodeIds: [...selected].sort(), edgeIds, hasPath: true }
}
