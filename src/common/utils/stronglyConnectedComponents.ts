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
    for (const target of targets) incoming.get(target)!.add(source)
  const visited = new Set<Vertex>(),
    finished: Vertex[] = []
  for (const vertex of outgoing.keys()) {
    const stack: [Vertex, boolean][] = [[vertex, false]]
    while (stack.length) {
      const [current, done] = stack.pop()!
      if (done) {
        finished.push(current)
        continue
      }
      if (visited.has(current)) continue
      visited.add(current)
      stack.push([current, true])
      for (const next of outgoing.get(current)!) if (!visited.has(next)) stack.push([next, false])
    }
  }
  const assigned = new Set<Vertex>(),
    components: [Vertex, ...Vertex[]][] = []
  for (const vertex of finished.reverse()) {
    if (assigned.has(vertex)) continue
    const component: Vertex[] = [],
      stack = [vertex]
    assigned.add(vertex)
    while (stack.length) {
      const current = stack.pop()!
      component.push(current)
      for (const previous of incoming.get(current)!)
        if (!assigned.has(previous)) {
          assigned.add(previous)
          stack.push(previous)
        }
    }
    // The stack starts with vertex, so the loop always appends at least that member.
    components.push(component as [Vertex, ...Vertex[]])
  }
  return components
}
