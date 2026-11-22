import type { Node } from 'reactflow'
import {
  hasMeasuredDimensions,
  hasParentPosition,
  type MeasuredDimensions,
} from './measuredGeometry'

/** Supported outline alignments and equal-gap distributions. */
export type ManualLayoutAction =
  'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'horizontal' | 'vertical'
/** User-facing reasons for leaving the selection unchanged. */
export type LayoutFailure = 'selection' | 'dimensions' | 'locked' | 'space'
/** Shared early return for selection validation and layout calculations. */
type LayoutRejection = { ok: false; reason: LayoutFailure }
/** Complete arrangement or atomic refusal with no partial node update. */
export type LayoutResult<T extends Node = Node> = { ok: true; nodes: T[] } | LayoutRejection

/** Check that a layout can use the selected nodes and their active-axis bounds.
 * @param nodes - Current canvas nodes in document order.
 * @param minimum - Required number of selected nodes.
 * @param axis - Canvas coordinate used to calculate the selection bounds.
 * @returns Measured selection and bounds, or the first validation failure.
 */
export function validateLayoutSelection<T extends Node>(
  nodes: readonly T[],
  minimum: number,
  axis: 'x' | 'y',
):
  { ok: true; selected: (T & MeasuredDimensions)[]; start: number; end: number } | LayoutRejection {
  const selected = nodes.filter(node => node.selected)
  if (selected.length < minimum) return { ok: false, reason: 'selection' }
  if (selected.some(node => node.draggable === false || hasParentPosition(node)))
    return { ok: false, reason: 'locked' }
  if (
    !selected.every(
      (node): node is T & MeasuredDimensions =>
        hasMeasuredDimensions(node) &&
        Number.isFinite(node.position.x) &&
        Number.isFinite(node.position.y),
    )
  ) {
    return { ok: false, reason: 'dimensions' }
  }
  const size = axis === 'x' ? 'width' : 'height'
  const start = Math.min(...selected.map(node => node.position[axis]))
  const end = Math.max(...selected.map(node => node.position[axis] + node[size]))
  if (!Number.isFinite(end)) return { ok: false, reason: 'dimensions' }
  return { ok: true, selected, start, end }
}

/** Arrange selected node outlines in canvas coordinates without changing graph data.
 * @param nodes - Current measured canvas nodes; unselected nodes retain their identity.
 * @param action - Alignment edge/center or equal-gap distribution axis.
 * @returns Atomic position update, or a reason why the entire operation is unavailable.
 */
export function arrangeNodes<T extends Node>(
  nodes: T[],
  action: ManualLayoutAction,
): LayoutResult<T> {
  const distribute = action === 'horizontal' || action === 'vertical'
  const axis = ['left', 'center', 'right', 'horizontal'].includes(action) ? 'x' : 'y'
  const validation = validateLayoutSelection(nodes, distribute ? 3 : 2, axis)
  if (!validation.ok) return validation
  const { selected, start, end } = validation
  const size = axis === 'x' ? 'width' : 'height'
  const positions = new Map<string, number>()
  if (distribute) {
    // Stable sorting preserves document order when two nodes start at the same coordinate.
    const ordered = [...selected].sort((a, b) => a.position[axis] - b.position[axis])
    const gap =
      (end - start - ordered.reduce((total, node) => total + node[size], 0)) / (ordered.length - 1)
    if (!Number.isFinite(gap) || gap < 0) return { ok: false, reason: 'space' }
    let cursor = start
    for (const node of ordered) {
      positions.set(node.id, cursor)
      cursor += node[size] + gap
    }
  } else {
    for (const node of selected) {
      const value =
        action === 'left' || action === 'top'
          ? start
          : action === 'right' || action === 'bottom'
            ? end - node[size]
            : (start + end - node[size]) / 2
      positions.set(node.id, value)
    }
  }
  if ([...positions.values()].some(value => !Number.isFinite(value)))
    return { ok: false, reason: 'space' }
  return {
    ok: true,
    nodes: nodes.map(node => {
      const value = positions.get(node.id)
      return value === undefined || value === node.position[axis]
        ? node
        : { ...node, position: { ...node.position, [axis]: value } }
    }),
  }
}
