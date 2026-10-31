/** Partition a closed directed graph into strongly connected member sets.
 * Members are not a directed path; singleton components may be acyclic.
 * @param outgoing - Adjacency whose targets are all present as keys.
 * @returns Components in traversal order, without recursion depth limits.
 */
export function stronglyConnectedComponents(
  outgoing: ReadonlyMap<string, ReadonlySet<string>>,
): [string, ...string[]][] {
  const incoming = new Map([...outgoing.keys()].map(id => [id, new Set<string>()]))
  for (const [source, targets] of outgoing)
    for (const target of targets) incoming.get(target)!.add(source)
  const visited = new Set<string>(),
    finished: string[] = []
  for (const id of outgoing.keys()) {
    const stack: [string, boolean][] = [[id, false]]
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
  const assigned = new Set<string>(),
    components: [string, ...string[]][] = []
  for (const id of finished.reverse()) {
    if (assigned.has(id)) continue
    const component: string[] = [],
      stack = [id]
    assigned.add(id)
    while (stack.length) {
      const current = stack.pop()!
      component.push(current)
      for (const previous of incoming.get(current)!)
        if (!assigned.has(previous)) {
          assigned.add(previous)
          stack.push(previous)
        }
    }
    // The stack starts with id, so the loop always appends at least that member.
    components.push(component as [string, ...string[]])
  }
  return components
}
