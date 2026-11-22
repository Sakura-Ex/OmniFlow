import type { GeometryInputSnapshot } from './geometry-input'

/** Node record from the validated input manifest, including persisted positioning data. */
type Node = GeometryInputSnapshot['inputManifest']['nodes'][number]

export const geometryTolerance = 0.5

/** Resolve a validated node's absolute position and locate the first out-of-tolerance axis. */
export function checkGeometryPosition(
  node: Node,
  nodes: ReadonlyMap<string, Node>,
  measured: Node['position'],
) {
  const expected = { ...node.position }
  for (let parent = node.parentNode; parent;) {
    const ancestor = nodes.get(parent)!
    expected.x += ancestor.position.x
    expected.y += ancestor.position.y
    parent = ancestor.parentNode
  }
  const axis = (['x', 'y'] as const).find(
    axis => Math.abs(measured[axis] - expected[axis]) > geometryTolerance,
  )
  return { expected, axis }
}
