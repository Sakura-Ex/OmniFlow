import type { Node } from 'reactflow'
import type { NodeGroup } from './nodeGroups'

/** Measured node outlines keep this gap from the frame sides and bottom. */
export const GROUP_FRAME_PADDING = 24
/** Reserved title strip, followed by the normal padding above the first member. */
export const GROUP_FRAME_TITLE_HEIGHT = 40

/** Derived presentation only; frames are neither graph nodes nor persisted geometry. */
export interface GroupFrame {
  id: string
  name: string
  nodeIds: string[]
  x: number
  y: number
  width: number
  height: number
  selected: boolean
  partiallySelected: boolean
}

/** Compute complete group outlines from real renderer measurements and current positions.
 * Groups remain separate even when their names or outlines overlap. Empty groups,
 * incomplete measurements, hidden/missing members and unsupported parent-relative
 * coordinates suppress the whole frame rather than drawing a misleading subset.
 * @param groups - Current ordered group identities and complete memberships.
 * @param nodes - Current renderer nodes, including measured width/height and live drag positions.
 * @returns Detached complete frames in document group order, without changing graph inputs.
 */
export function groupFrames(groups: readonly NodeGroup[], nodes: readonly Node[]): GroupFrame[] {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const frames: GroupFrame[] = []
  for (const group of groups) {
    if (!group.nodeIds.length) continue
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity,
      selectedCount = 0,
      complete = true
    for (const id of group.nodeIds) {
      const node = byId.get(id)
      if (
        !node ||
        node.hidden ||
        node.parentNode ||
        node.parentId ||
        !Number.isFinite(node.width) ||
        !Number.isFinite(node.height) ||
        node.width! <= 0 ||
        node.height! <= 0 ||
        !Number.isFinite(node.position?.x) ||
        !Number.isFinite(node.position?.y) ||
        !Number.isFinite(node.position.x + node.width!) ||
        !Number.isFinite(node.position.y + node.height!)
      ) {
        complete = false
        break
      }
      left = Math.min(left, node.position.x)
      top = Math.min(top, node.position.y)
      right = Math.max(right, node.position.x + node.width!)
      bottom = Math.max(bottom, node.position.y + node.height!)
      if (node.selected) selectedCount++
    }
    if (!complete) continue
    const x = left - GROUP_FRAME_PADDING,
      y = top - GROUP_FRAME_TITLE_HEIGHT - GROUP_FRAME_PADDING
    const width = right - left + GROUP_FRAME_PADDING * 2
    const height = bottom - top + GROUP_FRAME_TITLE_HEIGHT + GROUP_FRAME_PADDING * 2
    if (![x, y, width, height, x + width, y + height].every(Number.isFinite)) continue
    frames.push({
      id: group.id,
      name: group.name,
      nodeIds: [...group.nodeIds],
      x,
      y,
      width,
      height,
      selected: selectedCount === group.nodeIds.length,
      partiallySelected: selectedCount > 0 && selectedCount < group.nodeIds.length,
    })
  }
  return frames
}
