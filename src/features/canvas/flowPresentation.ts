import { t, type Locale } from '@/common/i18n'
import type { GraphNode } from '@/common/types/graphNode'
import type { Edge } from 'reactflow'

const highlightedNodes = new WeakMap<GraphNode, Map<string, GraphNode>>()

/** Add transient inspection classes without replacing unaffected node identities.
 * @param nodes - Authoritative renderer nodes.
 * @param inspected - Nodes in the active network inspection.
 * @param located - Nodes in the active problem location.
 * @returns The original array when no node is highlighted.
 */
export function presentFlowNodes(
  nodes: GraphNode[],
  inspected: ReadonlySet<string>,
  located: ReadonlySet<string>,
): GraphNode[] {
  if (!inspected.size && !located.size) return nodes
  return nodes.map(node => {
    const isInspected = inspected.has(node.id),
      isLocated = located.has(node.id)
    if (!isInspected && !isLocated) return node
    const suffix = `${isInspected ? ' network-inspected' : ''}${isLocated ? ' problem-located' : ''}`
    let variants = highlightedNodes.get(node)
    if (!variants) {
      variants = new Map()
      highlightedNodes.set(node, variants)
    }
    const cached = variants.get(suffix)
    if (cached) return cached
    const presented = {
      ...node,
      className: `${node.className ?? ''}${suffix}`,
    }
    variants.set(suffix, presented)
    return presented
  })
}

/** Add transient edge classes and the default accessible label without replacing unrelated edges.
 * @param edges - Authoritative renderer edges.
 * @param inspected - Edges in the active network inspection.
 * @param located - Edges in the active problem location.
 * @param locale - Current UI language for newly assigned labels.
 * @returns The original array when every edge already retains its identity.
 */
export function presentFlowEdges(
  edges: Edge[],
  inspected: ReadonlySet<string>,
  located: ReadonlySet<string>,
  locale: Locale,
): Edge[] {
  if (!inspected.size && !located.size && edges.every(edge => edge.ariaLabel !== undefined))
    return edges
  return edges.map(edge => {
    const isInspected = inspected.has(edge.id),
      isLocated = located.has(edge.id)
    const className = `${edge.className ?? ''}${isInspected ? ' network-inspected' : ''}${isLocated ? ' problem-located' : ''}`
    const ariaLabel =
      edge.ariaLabel ?? t('shell.edgeFromTo', { source: edge.source, target: edge.target }, locale)
    if (!isInspected && !isLocated && !className && edge.ariaLabel === ariaLabel) return edge
    return { ...edge, className: className || undefined, ariaLabel }
  })
}
