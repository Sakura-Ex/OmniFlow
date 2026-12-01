import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import {
  prepareModifierAdditionBatch,
  type ModifierAdditionBatchInput,
  type ModifierAdditionBatchPreview,
} from '@/features/modifier/batchModifierAddition'
import {
  disconnectNewGlobalPorts,
  editableRoutingPorts,
} from '@/features/recipe/routingTransitions'

/** Capture recipe inputs and writers for one synchronous preparation stage.
 * @param selection - Accepted node and edge identities; omitted when checking a commit.
 * @returns Current explicit batch inputs and stable mutation capabilities.
 */
function captureModifierAdditionContext(selection?: string) {
  const canvas = useCanvasStore.getState()
  const selected = selection ? (JSON.parse(selection) as [string[], string[]]) : null
  const nodes = selected
    ? canvas.nodes.map(node => ({ ...node, selected: selected[0].includes(node.id) }))
    : canvas.nodes
  const edges = selected
    ? canvas.edges.map(edge => ({ ...edge, selected: selected[1].includes(edge.id) }))
    : canvas.edges
  const recipes = useRecipeStore.getState()
  const input: ModifierAdditionBatchInput = {
    nodes,
    edges,
    recipes: recipes.dumpAll(),
    environment: useSettingsStore.getState().units,
  }
  return { input, setRecipe: recipes.setRecipe, setEdges: canvas.setEdges }
}

/** Capture authoritative recipe inputs, optionally projecting the accepted workspace selection.
 * @param selection - Accepted node and edge identities; omitted when checking a commit.
 * @returns Current explicit batch inputs.
 */
export function readModifierAdditionInput(selection?: string): ModifierAdditionBatchInput {
  return captureModifierAdditionContext(selection).input
}

/** Prepare every recipe and routing consequence before one reversible batch commit.
 * @param preview - The reviewed modifier, parameters, position and targets.
 * @param context - Document identity and existing rollback-capable history.
 * @param context.identity - Identity captured with the draft.
 * @param context.getDocumentIdentity - Current application document identity.
 * @param context.commit - Execute the whole edit atomically.
 * @returns Success or an actionable failure without discarding the draft.
 */
export function commitModifierAddition(
  preview: ModifierAdditionBatchPreview,
  {
    identity,
    getDocumentIdentity,
    commit,
  }: {
    identity: unknown
    /** Read the active document session token. */
    getDocumentIdentity: () => unknown
    /**
     * Commit validated modifier changes as a single history entry.
     * @param action - Synchronous modifier edit.
     */
    commit: (action: () => void) => void
  },
): { ok: true } | { ok: false; reason: 'stale' | 'invalid'; message?: string } {
  if (identity !== getDocumentIdentity()) return { ok: false, reason: 'stale' }
  try {
    const { input, setRecipe, setEdges } = captureModifierAdditionContext(),
      result = prepareModifierAdditionBatch(preview, input)
    if (!result.ok) return result
    let edges = input.edges
    for (const [id, recipe] of Object.entries(result.recipes)) {
      const previous = input.recipes[id]
      if (previous === undefined) return { ok: false, reason: 'stale' }
      edges = disconnectNewGlobalPorts(
        id,
        editableRoutingPorts('recipeNode', previous),
        editableRoutingPorts('recipeNode', recipe),
        edges,
      )
    }
    if (result.changed)
      commit(() => {
        for (const [id, recipe] of Object.entries(result.recipes)) setRecipe(id, recipe)
        if (edges !== input.edges) setEdges(edges)
      })
    return { ok: true }
  } catch (failure) {
    return {
      ok: false,
      reason: 'invalid',
      message: failure instanceof Error ? failure.message : String(failure),
    }
  }
}
