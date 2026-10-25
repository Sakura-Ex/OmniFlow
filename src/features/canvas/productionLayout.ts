import { internalsSymbol, Position, type Edge, type Node } from 'reactflow'
import { arrangeNodes, type LayoutResult } from './manualLayout'
import type { NodeGroup } from './nodeGroups'

/** Production axis; existing callers retain left-to-right placement by default. */
export type ProductionLayoutDirection = 'horizontal' | 'vertical'

/** Optional current-document groups partition the selected graph without expanding selection. */
export interface ProductionLayoutOptions {
  direction: ProductionLayoutDirection
  groups?: readonly NodeGroup[]
}

/** Lay out the selected wired graph along one production axis.
 * Cycles are condensed before ranking; members share a rank and stack across it.
 * @param nodes - Measured nodes, including optional measured handle offsets.
 * @param edges - Existing directed wires; no connections are added or removed.
 * @param measuredNodes - Optional current renderer measurements for handle anchoring.
 * @param options - Production direction and optional ordered group lanes.
 * @param options.direction - Left to right or top to bottom, without moving node handles.
 * @param options.groups - Current groups; undefined preserves ordinary production layout.
 * @returns New node positions or an atomic validation failure.
 */
export function arrangeProduction(nodes: Node[], edges: Edge[], measuredNodes: Node[] = nodes, options: ProductionLayoutOptions = { direction: 'horizontal' }): LayoutResult {
  const { direction, groups } = options
  const validation = arrangeNodes(nodes, 'left')
  if (!validation.ok) return validation
  const selected = nodes.filter(node => node.selected)
  const byId = new Map(selected.map(node => [node.id, node]))
  const measured = new Map(measuredNodes.map(node => [node.id, node]))
  const membership = new Map(groups?.flatMap((group, index) => group.nodeIds.map(id => [id, index] as const)))
  const laneOf = (id: string) => groups === undefined ? 0 : membership.get(id) ?? groups.length
  const membersByLane = new Map<number, Node[]>()
  for (const node of selected) {
    const lane = laneOf(node.id), members = membersByLane.get(lane) ?? []
    members.push(node)
    membersByLane.set(lane, members)
  }
  const lanes = [...membersByLane.keys()].sort((a, b) => a - b)
  const axis = direction === 'horizontal'
    ? { main: 'x', cross: 'y', mainSize: 'width', crossSize: 'height' } as const
    : { main: 'y', cross: 'x', mainSize: 'height', crossSize: 'width' } as const
  const point = (main: number, cross: number) => direction === 'horizontal' ? { x: main, y: cross } : { x: cross, y: main }
  const facingAxis = (position: Position) => direction === 'horizontal'
    ? position === Position.Left || position === Position.Right
    : position === Position.Top || position === Position.Bottom
  const obstacles = []
  for (const node of nodes.filter(node => !node.selected && !node.hidden)) {
    const renderer = measured.get(node.id)
    const position = node.parentNode || node.parentId ? renderer?.positionAbsolute ?? node.positionAbsolute : node.position
    if (!position) return { ok: false, reason: 'locked' }
    const width = renderer?.width ?? node.width, height = renderer?.height ?? node.height
    if (!Number.isFinite(width) || !Number.isFinite(height) || width! <= 0 || height! <= 0
      || !Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.x + width!) || !Number.isFinite(position.y + height!)) return { ok: false, reason: 'dimensions' }
    obstacles.push({ position, width: width!, height: height! })
  }
  const wires = edges.filter(edge => byId.has(edge.source) && byId.has(edge.target))
  const outgoing = new Map(selected.map(node => [node.id, new Set<string>()]))
  const incoming = new Map(selected.map(node => [node.id, new Set<string>()]))
  for (const edge of wires) {
    outgoing.get(edge.source)!.add(edge.target)
    incoming.get(edge.target)!.add(edge.source)
  }

  // Iterative Kosaraju traversal also handles long chains without exhausting the JS stack.
  const visited = new Set<string>(), finished: string[] = []
  for (const node of selected) {
    const stack: [string, boolean][] = [[node.id, false]]
    while (stack.length) {
      const [id, done] = stack.pop()!
      if (done) { finished.push(id); continue }
      if (visited.has(id)) continue
      visited.add(id)
      stack.push([id, true])
      for (const next of outgoing.get(id)!) if (!visited.has(next)) stack.push([next, false])
    }
  }
  const componentOf = new Map<string, number>(), components: Node[][] = []
  for (const id of finished.reverse()) {
    if (componentOf.has(id)) continue
    const component: Node[] = [], index = components.length, stack = [id]
    componentOf.set(id, index)
    while (stack.length) {
      const current = stack.pop()!
      component.push(byId.get(current)!)
      for (const previous of incoming.get(current)!) if (!componentOf.has(previous)) {
        componentOf.set(previous, index)
        stack.push(previous)
      }
    }
    component.sort((a, b) => a.position[axis.cross] - b.position[axis.cross] || a.position[axis.main] - b.position[axis.main] || a.id.localeCompare(b.id))
    components.push(component)
  }
  const successors = components.map(() => new Set<number>())
  const indegree = components.map(() => 0), ranks = components.map(() => 0)
  for (const edge of wires) {
    const source = componentOf.get(edge.source)!, target = componentOf.get(edge.target)!
    if (source !== target && !successors[source].has(target)) { successors[source].add(target); indegree[target]++ }
  }
  const queue = indegree.flatMap((degree, index) => degree === 0 ? [index] : [])
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const index = queue[cursor]
    for (const target of successors[index]) {
      ranks[target] = Math.max(ranks[target], ranks[index] + 1)
      if (--indegree[target] === 0) queue.push(target)
    }
  }
  const originMain = Math.min(...selected.map(node => node.position[axis.main]))
  const originCross = Math.min(...selected.map(node => node.position[axis.cross]))
  const positions = new Map<string, { x: number; y: number }>()
  const crossGap = 64, rankGap = 160, laneGap = 160
  // Rank the complete selected graph once, then split even cyclic components by
  // lane. Cross-group wires retain their ranks but do not pull lanes together.
  const blocks = components.flatMap((members, index) => {
    const byLane = new Map<number, Node[]>()
    for (const member of members) {
      const lane = laneOf(member.id)
      const laneMembers = byLane.get(lane) ?? []
      laneMembers.push(member)
      byLane.set(lane, laneMembers)
    }
    return [...byLane].map(([lane, members]) => ({ members, index, lane }))
  })
  let main = originMain
  for (let rank = 0; rank <= Math.max(...ranks); rank++) {
    const ranked = blocks.filter(block => ranks[block.index] === rank)
    const desiredCross = (members: Node[]) => {
      const aligned: number[] = []
      let offset = 0
      for (const member of members) {
        for (const edge of wires.filter(wire => wire.target === member.id && positions.has(wire.source) && laneOf(wire.source) === laneOf(member.id))) {
          const source = byId.get(edge.source)!
          const sourceHandle = measured.get(source.id)?.[internalsSymbol]?.handleBounds?.source?.find(handle => handle.id === edge.sourceHandle)
          const targetHandle = measured.get(member.id)?.[internalsSymbol]?.handleBounds?.target?.find(handle => handle.id === edge.targetHandle)
          // Side-facing ports remain on the sides in vertical mode. Center those
          // nodes rather than drifting one full node width on every rank.
          aligned.push(positions.get(source.id)![axis.cross] + (sourceHandle && facingAxis(sourceHandle.position) ? sourceHandle[axis.cross] + sourceHandle[axis.crossSize] / 2 : source[axis.crossSize]! / 2)
            - (targetHandle && facingAxis(targetHandle.position) ? targetHandle[axis.cross] + targetHandle[axis.crossSize] / 2 : member[axis.crossSize]! / 2) - offset)
        }
        offset += member[axis.crossSize]! + crossGap
      }
      return aligned.length ? aligned.reduce((sum, value) => sum + value, 0) / aligned.length : members[0].position[axis.cross]
    }
    const rankedByLane = new Map<number, typeof ranked>()
    for (const block of ranked) {
      const laneBlocks = rankedByLane.get(block.lane) ?? []
      laneBlocks.push(block)
      rankedByLane.set(block.lane, laneBlocks)
    }
    for (const laneBlocks of rankedByLane.values()) {
      const ordered = laneBlocks.map(block => ({ ...block, cross: desiredCross(block.members) })).sort((a, b) => a.cross - b.cross || a.index - b.index)
      let end = originCross
      for (const block of ordered) {
        let cross = Math.max(end, block.cross)
        for (const member of block.members) {
          positions.set(member.id, point(main, cross))
          cross += member[axis.crossSize]! + crossGap
        }
        end = cross
      }
    }
    main += Math.max(...ranked.flatMap(block => block.members.map(member => member[axis.mainSize]!))) + rankGap
  }
  if (groups !== undefined) {
    let nextCross = originCross
    for (const lane of lanes) {
      const members = membersByLane.get(lane)!
      const start = Math.min(...members.map(node => positions.get(node.id)![axis.cross]))
      const end = Math.max(...members.map(node => positions.get(node.id)![axis.cross] + node[axis.crossSize]!))
      for (const member of members) positions.get(member.id)![axis.cross] += nextCross - start
      nextCross += end - start + laneGap
    }
  }
  // Shift the entire envelope across ranks. Sorted forbidden intervals give the
  // first nonnegative safe offset in one finite pass, preserving internal layout.
  const mainStart = Math.min(...selected.map(node => positions.get(node.id)![axis.main]))
  const mainEnd = Math.max(...selected.map(node => positions.get(node.id)![axis.main] + node[axis.mainSize]!))
  const crossStart = Math.min(...selected.map(node => positions.get(node.id)![axis.cross]))
  const crossEnd = Math.max(...selected.map(node => positions.get(node.id)![axis.cross] + node[axis.crossSize]!))
  const forbidden = obstacles.filter(obstacle => obstacle.position[axis.main] < mainEnd && obstacle.position[axis.main] + obstacle[axis.mainSize] > mainStart)
    .map(obstacle => ({ start: obstacle.position[axis.cross] - crossEnd - crossGap, end: obstacle.position[axis.cross] + obstacle[axis.crossSize] - crossStart + crossGap }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
  let shift = 0
  for (const interval of forbidden) if (shift > interval.start && shift < interval.end) shift = interval.end
  if (!Number.isFinite(shift)) return { ok: false, reason: 'dimensions' }
  if (shift) for (const position of positions.values()) position[axis.cross] += shift
  if (selected.some(node => {
    const position = positions.get(node.id)!
    return !Number.isFinite(position.x) || !Number.isFinite(position.y)
      || !Number.isFinite(position.x + node.width!) || !Number.isFinite(position.y + node.height!)
  })) return { ok: false, reason: 'dimensions' }
  return { ok: true, nodes: nodes.map(node => {
    const position = positions.get(node.id)
    return !position || (position.x === node.position.x && position.y === node.position.y) ? node : { ...node, position }
  }) }
}
