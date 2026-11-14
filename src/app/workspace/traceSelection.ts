import type { Viewport } from 'reactflow'
import type { Node } from 'reactflow'
import { stripCalculationResults } from '@/common/utils/calculationState'
import type { CanvasStore } from '@/features/canvas/canvas.store'
import type { TopologyInspectionInput } from '@/features/calculation/networkTopology'
import type { NetworkTraceResult } from '@/features/calculation/analysis/networkTrace'
import { captureNetworkInput } from '@/features/canvas/networkInput'

/** Keep previews tied to document content while ignoring selection and solver output.
 * @param input - Current structural inputs.
 * @returns Comparison key for guarded selection commits.
 */
export function traceInputKey(input: TopologyInspectionInput): string {
  return JSON.stringify({
    ...input,
    nodes: input.nodes.map(node => ({
      id: node.id,
      type: node.type,
      position: node.position,
      hidden: node.hidden,
      data: stripCalculationResults(node.data),
    })),
    edges: input.edges.map(edge => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
      hidden: edge.hidden,
    })),
  })
}

/** Commit a reviewed selection after the caller has resolved editor drafts.
 * @param baseline - Document key captured for the displayed preview.
 * @param result - Confirmed query members and physical edges.
 * @param setSelection - Stable action that commits selection against the current graph.
 * @returns Whether selection changed, or why it was left untouched.
 */
export function applyTraceSelection(
  baseline: string,
  result: NetworkTraceResult,
  setSelection: CanvasStore['setSelection'],
): 'applied' | 'stale' | 'empty' {
  const { input } = captureNetworkInput()
  if (traceInputKey(input) !== baseline) return 'stale'
  const nodes = new Set(result.nodeIds)
  if (!result.hasPath || !input.nodes.some(node => nodes.has(node.id))) return 'empty'
  setSelection({
    type: 'explicit',
    nodeIds: result.nodeIds,
    edgeIds: result.edgeIds,
  })
  return 'applied'
}

/** Count hidden, unmeasured and not fully visible nodes before replacing selection.
 * @param nodes - Selected preview members.
 * @param viewport - Current canvas transform.
 * @param size - Canvas viewport dimensions.
 * @param size.width - Visible canvas width in CSS pixels.
 * @param size.height - Visible canvas height in CSS pixels.
 * @returns Separate counts, avoiding a guessed visibility claim for unmeasured nodes.
 */
export function traceSelectionScope(
  nodes: Node[],
  viewport: Viewport,
  size: { width: number; height: number },
) {
  let hidden = 0,
    outside = 0,
    unknown = 0
  for (const node of nodes) {
    if (node.hidden) {
      hidden++
      continue
    }
    if (!node.width || !node.height) {
      unknown++
      continue
    }
    const position = node.positionAbsolute ?? node.position
    const left = position.x * viewport.zoom + viewport.x,
      top = position.y * viewport.zoom + viewport.y
    if (
      left < 0 ||
      top < 0 ||
      left + node.width * viewport.zoom > size.width ||
      top + node.height * viewport.zoom > size.height
    )
      outside++
  }
  return { hidden, outside, unknown }
}
