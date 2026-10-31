import type { PortNetworkTopology } from './networkTopology'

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
  const append = (index: Map<string, Set<string>>, source: string, target: string) => {
    const values = index.get(source) ?? new Set<string>()
    values.add(target)
    index.set(source, values)
  }
  for (const edge of topology.validEdges) {
    append(outgoing, edge.source, edge.target)
    append(incoming, edge.target, edge.source)
  }
  const buses = query.includeGlobalBus ? topology.nets.filter(net => net.global) : []
  const inputBuses = new Map<string, Set<number>>(),
    outputBuses = new Map<string, Set<number>>()
  buses.forEach((bus, index) =>
    bus.ports.forEach(port => {
      const map = port.direction === 'input' ? inputBuses : outputBuses
      const values = map.get(port.nodeId) ?? new Set<number>()
      values.add(index)
      map.set(port.nodeId, values)
    }),
  )
  const walk = (seeds: string[], direction: Direction, direct = false) => {
    const visited = new Set(seeds),
      queue = [...visited],
      visitedBuses = new Set<number>()
    const count = direct ? queue.length : Infinity
    for (let cursor = 0; cursor < queue.length && cursor < count; cursor++) {
      const node = queue[cursor]
      const add = (id: string) => {
        if (!visited.has(id)) {
          visited.add(id)
          queue.push(id)
        }
      }
      if (direction !== 'input') outgoing.get(node)?.forEach(add)
      if (direction !== 'output') incoming.get(node)?.forEach(add)
      const memberships = new Set([
        ...(direction !== 'input' ? (outputBuses.get(node) ?? []) : []),
        ...(direction !== 'output' ? (inputBuses.get(node) ?? []) : []),
      ])
      for (const index of memberships) {
        if (visitedBuses.has(index)) continue
        visitedBuses.add(index)
        for (const port of buses[index].ports) {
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
