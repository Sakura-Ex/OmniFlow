import { internalsSymbol, Position, type Edge, type Node, type XYPosition } from 'reactflow'
import { validateLayoutSelection, type LayoutResult } from './manualLayout'
import { hasMeasuredOutline, hasParentPosition, type MeasuredDimensions } from './measuredGeometry'
import type { NodeGroup } from './nodeGroups'
import { rankProductionGraph, type ProductionLayoutMember } from './productionLayoutGraph'

/** Production axis; existing callers retain left-to-right placement by default. */
export type ProductionLayoutDirection = 'horizontal' | 'vertical'

/** Optional current-document groups partition the selected graph without expanding selection. */
export interface ProductionLayoutOptions {
  direction: ProductionLayoutDirection
  groups?: readonly NodeGroup[]
}

/** Outline for one selected document occurrence sharing its graph vertex's position. */
type PlacedOutline = MeasuredDimensions & { position: XYPosition; lane: number }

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
export function arrangeProduction<T extends Node>(
  nodes: T[],
  edges: Edge[],
  measuredNodes: Node[] = nodes,
  options: ProductionLayoutOptions = { direction: 'horizontal' },
): LayoutResult<T> {
  const { direction, groups } = options
  // Production uses the same horizontal input bounds in either direction.
  const validation = validateLayoutSelection(nodes, 2, 'x')
  if (!validation.ok) return validation
  const { selected, start: originX } = validation
  const measured = new Map(measuredNodes.map(node => [node.id, node]))
  /**
   * Read optional handle measurements from the current renderer node.
   * @param id - Canvas node instance ID.
   * @returns Measured handles when renderer internals are available.
   */
  const handleBounds = (id: string) => {
    const internals = measured.get(id)?.[internalsSymbol]
    return internals?.handleBounds
  }
  const membership = new Map(
    groups?.flatMap((group, index) => group.nodeIds.map(id => [id, index] as const)),
  )
  /**
   * Resolve the group lane for a node.
   * @param id - Canvas node instance ID.
   * @returns Group lane index, with ungrouped nodes after the explicit groups.
   */
  const laneOf = (id: string) => (groups === undefined ? 0 : (membership.get(id) ?? groups.length))
  const axis =
    direction === 'horizontal'
      ? ({ main: 'x', cross: 'y', mainSize: 'width', crossSize: 'height' } as const)
      : ({ main: 'y', cross: 'x', mainSize: 'height', crossSize: 'width' } as const)
  /**
   * Map main and cross coordinates into the requested layout orientation.
   * @param main - Coordinate in the production flow direction, in canvas pixels.
   * @param cross - Coordinate perpendicular to the flow direction, in canvas pixels.
   * @returns Canvas position with its coordinates in x/y order.
   */
  const point = (main: number, cross: number) =>
    direction === 'horizontal' ? { x: main, y: cross } : { x: cross, y: main }
  /**
   * Check whether a handle faces along the layout direction.
   * @param position - React Flow handle side.
   * @returns Whether the side lies on the layout's main axis.
   */
  const facingAxis = (position: Position) =>
    direction === 'horizontal'
      ? position === Position.Left || position === Position.Right
      : position === Position.Top || position === Position.Bottom
  const obstacles = []
  for (const node of nodes.filter(node => !node.selected && !node.hidden)) {
    const renderer = measured.get(node.id)
    const position = hasParentPosition(node)
      ? (renderer?.positionAbsolute ?? node.positionAbsolute)
      : node.position
    if (!position) return { ok: false, reason: 'locked' }
    const obstacle = {
      position,
      width: renderer?.width ?? node.width,
      height: renderer?.height ?? node.height,
    }
    if (!hasMeasuredOutline(obstacle)) return { ok: false, reason: 'dimensions' }
    obstacles.push(obstacle)
  }
  const components = rankProductionGraph(selected, edges)
  const originY = Math.min(...selected.map(node => node.position.y))
  const originMain = direction === 'horizontal' ? originX : originY
  const originCross = direction === 'horizontal' ? originY : originX
  const positions = new Map<string, XYPosition>()
  const placed = new Array<PlacedOutline>(selected.length)
  const crossGap = 64,
    rankGap = 160,
    laneGap = 160
  // Rank the complete selected graph once, then split even cyclic components by
  // lane. Cross-group wires retain their ranks but do not pull lanes together.
  /** At least one selected member from this component occupies the lane block. */
  type LaneMembers = [ProductionLayoutMember, ...ProductionLayoutMember[]]
  const blocks = components.flatMap(({ members, rank }, index) => {
    const orderedMembers = members.sort(
      ({ node: a }, { node: b }) =>
        a.position[axis.cross] - b.position[axis.cross] ||
        a.position[axis.main] - b.position[axis.main] ||
        a.id.localeCompare(b.id),
    )
    const byLane = new Map<number, LaneMembers>()
    for (const member of orderedMembers) {
      const lane = laneOf(member.node.id)
      const laneMembers = byLane.get(lane)
      if (laneMembers) laneMembers.push(member)
      else byLane.set(lane, [member])
    }
    return [...byLane].map(([lane, members]) => ({ members, index, lane, rank }))
  })
  let main = originMain
  const lastRank = Math.max(...components.map(component => component.rank))
  for (let rank = 0; rank <= lastRank; rank++) {
    const ranked = blocks.filter(block => block.rank === rank)
    /**
     * Derive a cross-axis placement from connected members' anchor positions.
     * @param members - Nodes assigned to the candidate group lane.
     * @returns Preferred cross-axis coordinate in canvas pixels, falling back to the first member's position.
     */
    const desiredCross = (members: LaneMembers) => {
      const aligned: number[] = []
      let offset = 0
      for (const { node: member, incoming } of members) {
        for (const { source, edge } of incoming) {
          const sourcePosition = positions.get(source.id)
          if (!sourcePosition || laneOf(source.id) !== laneOf(member.id)) continue
          const sourceHandle = handleBounds(source.id)?.source?.find(
            handle => handle.id === edge.sourceHandle,
          )
          const targetHandle = handleBounds(member.id)?.target?.find(
            handle => handle.id === edge.targetHandle,
          )
          // Side-facing ports remain on the sides in vertical mode. Center those
          // nodes rather than drifting one full node width on every rank.
          aligned.push(
            sourcePosition[axis.cross] +
              (sourceHandle && facingAxis(sourceHandle.position)
                ? sourceHandle[axis.cross] + sourceHandle[axis.crossSize] / 2
                : source[axis.crossSize] / 2) -
              (targetHandle && facingAxis(targetHandle.position)
                ? targetHandle[axis.cross] + targetHandle[axis.crossSize] / 2
                : member[axis.crossSize] / 2) -
              offset,
          )
        }
        offset += member[axis.crossSize] + crossGap
      }
      return aligned.length
        ? aligned.reduce((sum, value) => sum + value, 0) / aligned.length
        : members[0].node.position[axis.cross]
    }
    const rankedByLane = new Map<number, typeof ranked>()
    for (const block of ranked) {
      const laneBlocks = rankedByLane.get(block.lane) ?? []
      laneBlocks.push(block)
      rankedByLane.set(block.lane, laneBlocks)
    }
    for (const laneBlocks of rankedByLane.values()) {
      const ordered = laneBlocks
        .map(block => ({ ...block, cross: desiredCross(block.members) }))
        .sort((a, b) => a.cross - b.cross || a.index - b.index)
      let end = originCross
      for (const block of ordered) {
        let cross = Math.max(end, block.cross)
        for (const { node: member, occurrences } of block.members) {
          const position = point(main, cross)
          positions.set(member.id, position)
          for (const { node, index } of occurrences) {
            placed[index] = { position, width: node.width, height: node.height, lane: block.lane }
          }
          cross += member[axis.crossSize] + crossGap
        }
        end = cross
      }
    }
    main +=
      Math.max(...ranked.flatMap(block => block.members.map(({ node }) => node[axis.mainSize]))) +
      rankGap
  }
  // Occurrence indices keep placed outlines in selection order after rank placement.
  if (groups !== undefined) {
    const membersByLane = new Map<number, PlacedOutline[]>()
    for (const outline of placed) {
      const members = membersByLane.get(outline.lane) ?? []
      members.push(outline)
      membersByLane.set(outline.lane, members)
    }
    let nextCross = originCross
    for (const [, members] of [...membersByLane].sort(([a], [b]) => a - b)) {
      const start = Math.min(...members.map(node => node.position[axis.cross]))
      const end = Math.max(...members.map(node => node.position[axis.cross] + node[axis.crossSize]))
      for (const { position } of members) position[axis.cross] += nextCross - start
      nextCross += end - start + laneGap
    }
  }
  // Shift the entire envelope across ranks. Sorted forbidden intervals give the
  // first nonnegative safe offset in one finite pass, preserving internal layout.
  const mainStart = Math.min(...placed.map(node => node.position[axis.main]))
  const mainEnd = Math.max(...placed.map(node => node.position[axis.main] + node[axis.mainSize]))
  const crossStart = Math.min(...placed.map(node => node.position[axis.cross]))
  const crossEnd = Math.max(...placed.map(node => node.position[axis.cross] + node[axis.crossSize]))
  const forbidden = obstacles
    .filter(
      obstacle =>
        obstacle.position[axis.main] < mainEnd &&
        obstacle.position[axis.main] + obstacle[axis.mainSize] > mainStart,
    )
    .map(obstacle => ({
      start: obstacle.position[axis.cross] - crossEnd - crossGap,
      end: obstacle.position[axis.cross] + obstacle[axis.crossSize] - crossStart + crossGap,
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
  let shift = 0
  for (const interval of forbidden)
    if (shift > interval.start && shift < interval.end) shift = interval.end
  if (!Number.isFinite(shift)) return { ok: false, reason: 'dimensions' }
  if (shift) for (const position of positions.values()) position[axis.cross] += shift
  if (placed.some(outline => !hasMeasuredOutline(outline)))
    return { ok: false, reason: 'dimensions' }
  return {
    ok: true,
    nodes: nodes.map(node => {
      const position = positions.get(node.id)
      return !position || (position.x === node.position.x && position.y === node.position.y)
        ? node
        : { ...node, position }
    }),
  }
}
