import type { Node, XYPosition } from 'reactflow'

/** Check whether a node's stored position is relative to a parent.
 * @param node - Node with either supported parent reference.
 * @param node.parentId - Current renderer parent ID.
 * @param node.parentNode - Parent ID retained by 1.0.0 documents.
 * @returns Whether document-local coordinates require a parent offset.
 */
export function hasParentPosition(node: { parentId?: string; parentNode?: string }): boolean {
  return Boolean(node.parentId || node.parentNode)
}

/** Canvas measurements that can be used for outline arithmetic. */
export interface MeasuredDimensions {
  width: number
  height: number
}

/** Check renderer sizes before calculating any outline coordinates.
 * @param dimensions - Canvas node dimensions, which may be missing until measured.
 * @returns Whether both dimensions are finite and positive.
 */
export function hasMeasuredDimensions(
  dimensions: Pick<Node, 'width' | 'height'>,
): dimensions is MeasuredDimensions {
  const { width, height } = dimensions
  return (
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  )
}

/** Validate both axes when the operation needs the entire outline.
 * @param geometry - Renderer measurements and the position in canvas coordinates.
 * @returns Whether dimensions are finite and positive, and both axes have finite bounds.
 */
export function hasMeasuredOutline(
  geometry: Pick<Node, 'width' | 'height'> & { position?: XYPosition | null },
): geometry is MeasuredDimensions & { position: XYPosition } {
  const { position } = geometry
  return (
    hasMeasuredDimensions(geometry) &&
    position != null &&
    Number.isFinite(position.x) &&
    Number.isFinite(position.y) &&
    Number.isFinite(position.x + geometry.width) &&
    Number.isFinite(position.y + geometry.height)
  )
}
