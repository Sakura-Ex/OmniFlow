import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import {
  captureMachineLimitBatch,
  prepareMachineLimitBatch,
  type MachineLimitBatchInput,
  type MachineLimitBatchPreview,
} from '@/features/calculation/batchMachineLimits'

/** Capture the policy inputs and writer used by one synchronous preparation stage.
 * @returns Authoritative domain inputs and the Canvas policy writer.
 */
function captureMachineLimitBatchContext() {
  const canvas = useCanvasStore.getState()
  const input: MachineLimitBatchInput = {
    nodes: canvas.nodes,
    edges: canvas.edges,
    recipes: useRecipeStore.getState().recipes,
    configuration: canvas.networkConfiguration,
  }
  return { input, setNetworkConfiguration: canvas.setNetworkConfiguration }
}

/** Read current authoritative inputs, optionally projecting the workspace's accepted selection for initial display.
 * @param selection - Accepted workspace selection; omitted when checking an actual commit.
 * @returns Independent selection flags with authoritative recipes and policy references.
 */
export function readMachineLimitBatchInput(selection?: string): MachineLimitBatchInput {
  const { input } = captureMachineLimitBatchContext()
  if (!selection) return input
  const [nodes, edges] = JSON.parse(selection) as [string[], string[]]
  return {
    ...input,
    nodes: input.nodes.map(node => ({ ...node, selected: nodes.includes(node.id) })),
    edges: input.edges.map(edge => ({ ...edge, selected: edges.includes(edge.id) })),
  }
}

/** Apply only a reviewed operation bound through the application's existing document transaction.
 * @param preview - Selected machine targets and their reviewed policy baseline.
 * @param value - Explicit finite nonnegative bound, or unlimited null.
 * @param context - Document session and transaction owned by the application.
 * @param context.identity - Session identity captured with the editor draft.
 * @param context.getDocumentIdentity - Current document-session identity.
 * @param context.commit - Existing rollback-capable document history transaction.
 * @returns Preview and configuration from one fresh post-commit capture, or a refusal retaining the draft.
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
    /** Read the active document session token. */
    getDocumentIdentity: () => unknown
    /**
     * Commit validated machine limit changes as a single history entry.
     * @param action - Synchronous machine limit edit.
     */
    commit: (action: () => void) => void
  },
):
  | {
      ok: true
      preview: MachineLimitBatchPreview
      configuration: MachineLimitBatchInput['configuration']
    }
  | { ok: false; reason: 'stale' | 'invalid'; message?: string } {
  if (identity !== getDocumentIdentity()) return { ok: false, reason: 'stale' }
  const current = captureMachineLimitBatchContext()
  const prepared = prepareMachineLimitBatch(preview, value, current.input)
  if (!prepared.ok) return prepared
  try {
    if (prepared.changed) commit(() => current.setNetworkConfiguration(prepared.configuration))
    const { input } = captureMachineLimitBatchContext()
    return {
      ok: true,
      preview: captureMachineLimitBatch(input),
      configuration: input.configuration,
    }
  } catch (failure) {
    return {
      ok: false,
      reason: 'invalid',
      message: failure instanceof Error ? failure.message : String(failure),
    }
  }
}
