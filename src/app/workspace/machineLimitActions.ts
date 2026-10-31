import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import {
  captureMachineLimitBatch,
  prepareMachineLimitBatch,
  type MachineLimitBatchInput,
  type MachineLimitBatchPreview,
} from '@/features/calculation/batchMachineLimits'

/** Read current authoritative inputs, optionally projecting the workspace's accepted selection for initial display.
 * @param selection - Accepted workspace selection; omitted when checking an actual commit.
 * @returns Independent selection flags with authoritative recipes and policy references.
 */
export function readMachineLimitBatchInput(selection?: string): MachineLimitBatchInput {
  const canvas = useCanvasStore.getState()
  if (!selection)
    return {
      nodes: canvas.nodes,
      edges: canvas.edges,
      recipes: useRecipeStore.getState().recipes,
      configuration: canvas.networkConfiguration,
    }
  const [nodes, edges] = JSON.parse(selection) as [string[], string[]]
  return {
    nodes: canvas.nodes.map(node => ({ ...node, selected: nodes.includes(node.id) })),
    edges: canvas.edges.map(edge => ({ ...edge, selected: edges.includes(edge.id) })),
    recipes: useRecipeStore.getState().recipes,
    configuration: canvas.networkConfiguration,
  }
}

/** Apply only a reviewed operation bound through the application's existing document transaction.
 * @param preview - Selected machine targets and their reviewed policy baseline.
 * @param value - Explicit finite nonnegative bound, or unlimited null.
 * @param context - Document session and transaction owned by the application.
 * @param context.identity - Session identity captured with the editor draft.
 * @param context.getDocumentIdentity - Current document-session identity.
 * @param context.commit - Existing rollback-capable document history transaction.
 * @returns Fresh preview after success, or a refusal that retains the editor draft.
 */
export function commitMachineLimitBatch(
  preview: MachineLimitBatchPreview,
  value: number | null,
  {
    identity,
    getDocumentIdentity,
    commit,
  }: {
    identity: unknown
    getDocumentIdentity: () => unknown
    commit: (action: () => void) => void
  },
):
  | { ok: true; preview: MachineLimitBatchPreview }
  | { ok: false; reason: 'stale' | 'invalid'; message?: string } {
  if (identity !== getDocumentIdentity()) return { ok: false, reason: 'stale' }
  const prepared = prepareMachineLimitBatch(preview, value, readMachineLimitBatchInput())
  if (!prepared.ok) return prepared
  try {
    if (prepared.changed)
      commit(() => useCanvasStore.getState().setNetworkConfiguration(prepared.configuration))
    return { ok: true, preview: captureMachineLimitBatch(readMachineLimitBatchInput()) }
  } catch (failure) {
    return {
      ok: false,
      reason: 'invalid',
      message: failure instanceof Error ? failure.message : String(failure),
    }
  }
}
