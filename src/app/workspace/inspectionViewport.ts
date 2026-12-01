import type { Node, Rect, Viewport } from 'reactflow'
import { hasMeasuredOutline, hasParentPosition } from '@/features/canvas/measuredGeometry'

/** Reject unknown or overflowing CSS/canvas rectangles before composing bounds.
 * @param rect - Rectangle in one coordinate space.
 * @returns Whether its complete outline has usable finite coordinates.
 */
function validRect(rect: Rect): boolean {
  return (
    [rect.x, rect.y, rect.width, rect.height, rect.x + rect.width, rect.y + rect.height].every(
      Number.isFinite,
    ) &&
    rect.width > 0 &&
    rect.height > 0
  )
}

/** Fit measured members inside an unobscured canvas rectangle.
 * @param nodes - Members to locate; hidden/unmeasured nodes are excluded.
 * @param area - Available CSS-pixel rectangle relative to the canvas origin.
 * @param outlines - Additional presentation outlines to include, such as complete group titles.
 * @returns A bounded viewport, or undefined when no usable area or members exist.
 */
export function inspectionViewport(
  nodes: Node[],
  area: Rect,
  outlines: readonly Rect[] = [],
): Viewport | undefined {
  if (!validRect(area)) return undefined
  const measured = nodes.flatMap(node => {
    if (node.hidden || (hasParentPosition(node) && !node.positionAbsolute)) return []
    const geometry = {
      position: node.positionAbsolute ?? node.position,
      width: node.width,
      height: node.height,
    }
    if (!hasMeasuredOutline(geometry)) return []
    return [{ ...geometry.position, width: geometry.width, height: geometry.height }]
  })
  if (!measured.length || outlines.some(rect => !validRect(rect))) return undefined
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const rect of [...measured, ...outlines]) {
    left = Math.min(left, rect.x)
    top = Math.min(top, rect.y)
    right = Math.max(right, rect.x + rect.width)
    bottom = Math.max(bottom, rect.y + rect.height)
  }
  const width = right - left,
    height = bottom - top
  const paddedWidth = width * 1.15,
    paddedHeight = height * 1.15
  if (
    width <= 0 ||
    height <= 0 ||
    ![width, height, paddedWidth, paddedHeight].every(Number.isFinite)
  )
    return undefined
  const zoom = Math.max(0.08, Math.min(1, area.width / paddedWidth, area.height / paddedHeight))
  const viewport = {
    zoom,
    x: area.x + area.width / 2 - (left + width / 2) * zoom,
    y: area.y + area.height / 2 - (top + height / 2) * zoom,
  }
  return Object.values(viewport).every(Number.isFinite) ? viewport : undefined
}
