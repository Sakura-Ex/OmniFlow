/** Read a vertex's neighbors under the closed-graph contract.
 * @param graph - Forward or reverse adjacency.
 * @param vertex - Vertex referenced by the traversal.
 * @returns The stored neighbor set, including empty sets for isolated vertices.
 */
function neighbors<Vertex, Neighbors extends ReadonlySet<Vertex>>(
  graph: ReadonlyMap<Vertex, Neighbors>,
  vertex: Vertex,
): Neighbors {
  const adjacent = graph.get(vertex)
  if (!adjacent) throw new Error('Every edge target must be a vertex in the graph')
  return adjacent
}

/** Partition a closed directed graph into strongly connected member sets.
 * Members are not a directed path; singleton components may be acyclic.
 * @param outgoing - Adjacency whose targets are all present as keys.
 * @returns Components in traversal order, without recursion depth limits.
 */
export function stronglyConnectedComponents<Vertex>(
  outgoing: ReadonlyMap<Vertex, ReadonlySet<Vertex>>,
): [Vertex, ...Vertex[]][] {
  const incoming = new Map([...outgoing.keys()].map(vertex => [vertex, new Set<Vertex>()]))
  for (const [source, targets] of outgoing)
    for (const target of targets) neighbors(incoming, target).add(source)
  const visited = new Set<Vertex>(),
    finished: Vertex[] = []
  for (const vertex of outgoing.keys()) {
    const stack: [Vertex, boolean][] = [[vertex, false]]
    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      const [current, done] = frame
      if (done) {
        finished.push(current)
        continue
      }
      if (visited.has(current)) continue
      visited.add(current)
      stack.push([current, true])
      for (const next of neighbors(outgoing, current))
        if (!visited.has(next)) stack.push([next, false])
    }
  }
  const assigned = new Set<Vertex>(),
    components: [Vertex, ...Vertex[]][] = []
  for (const vertex of finished.reverse()) {
    if (assigned.has(vertex)) continue
    const component: [Vertex, ...Vertex[]] = [vertex]
    const stack: { vertex: Vertex }[] = []
    let current = vertex
    assigned.add(vertex)
    for (;;) {
      for (const previous of neighbors(incoming, current))
        if (!assigned.has(previous)) {
          assigned.add(previous)
          stack.push({ vertex: previous })
        }
      const next = stack.pop()
      if (!next) break
      current = next.vertex
      component.push(current)
    }
    components.push(component)
  }
  return components
}
