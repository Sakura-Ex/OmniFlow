import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { ActiveModifier, RecipeNodeData } from '@/common/types/recipe'
import type { UnitSnapshot } from '@/common/types/units'
import { documentKey } from '@/common/utils/saveBaseline'
import { getRecipeTypeDefinition } from '@/data/recipeTypes'
import { ensureRecipeDataShape, runModifierPipeline } from './modifier.pipeline'
import { requireModifierById } from './modifier.registry'
import { modifierPlacementIssue } from './modifier.validation'

/** One explicitly configured insertion, with no implicit dependency additions. */
export interface ModifierAdditionAction {
  modifierId: string
  state: Record<string, unknown>
  position: 'start' | 'end'
}

/** Authoritative store recipes carry resolved units; preparation never reads stores. */
export interface ModifierAdditionBatchInput {
  nodes: Node[]
  edges: Edge[]
  recipes: Record<string, RecipeNodeData>
  environment: UnitSnapshot
}

/** Reviewed candidates and deliberate exclusions, bound to their semantic inputs. */
export interface ModifierAdditionBatchPreview {
  action: ModifierAdditionAction
  targets: Array<{ nodeId: string; name: string; instanceId: string }>
  skipped: Array<{ nodeId: string; reason: 'notRecipe' | 'incompatible' | 'alreadyPresent' }>
  selectedEdgeIds: string[]
  baseline: string
}

/** Updated targets only, or an atomic refusal. Unselected recipes are never replaced. */
export type ModifierAdditionBatchResult =
  | { ok: true; recipes: Record<string, RecipeNodeData>; changed: boolean }
  | { ok: false; reason: 'stale' | 'invalid'; message: string }

/** Retain only inputs read by normalization and plugin evaluation.
 * @param recipe - Authoritative selected recipe.
 * @returns Comparison input excluding display names and calculation evidence.
 */
function recipeBaseline(recipe: RecipeNodeData) {
  /**
   * Strip display preferences so comparisons use the port's calculation data.
   * @param items - Port records before or after the modifier is added.
   * @returns Ports with display units omitted.
   */
  const ports = (items: RecipeNodeData['inputs']) =>
    items.map(({ displayUnit, ...port }) => {
      void displayUnit
      return port
    })
  return {
    type: recipe.recipe_type_id,
    parameters: recipe.recipe_type_parameters,
    configuration: recipe.recipe_type_configuration,
    overrides: recipe.recipe_type_utility_overrides,
    inputs: ports(recipe.base_inputs ?? recipe.inputs),
    outputs: ports(recipe.base_outputs ?? recipe.outputs),
    utilityInputs: ports(recipe.base_utility_inputs ?? []),
    utilityOutputs: ports(recipe.base_utility_outputs ?? []),
    duration: recipe.base_duration_seconds ?? recipe.duration_seconds,
    modifiers: recipe.active_modifiers,
  }
}

/** Validate insertion controls supplied by the editor or a retained preview.
 * @param action - Requested modifier identity, position and state.
 * @param action.modifierId - Definition to look up before inspecting the selection.
 * @param action.position - Requested end of the modifier sequence.
 * @param action.state - Control values that must form a record.
 */
function validateAction(action: { modifierId: string; position: unknown; state: unknown }) {
  requireModifierById(action.modifierId)
  if (action.position !== 'start' && action.position !== 'end')
    throw new Error('Choose the start or end of the modifier sequence')
  if (!action.state || typeof action.state !== 'object' || Array.isArray(action.state))
    throw new Error('Invalid modifier state')
}

/** Build detached candidates before exposing any mutation.
 * @param input - Explicit document inputs.
 * @param requested - User-selected definition, state and insertion position.
 * @returns Reviewed scope and fully checked replacements.
 */
function inspect(input: ModifierAdditionBatchInput, requested: ModifierAdditionAction) {
  const action = structuredClone(requested)
  validateAction(action)
  const targets: ModifierAdditionBatchPreview['targets'] = [],
    skipped: ModifierAdditionBatchPreview['skipped'] = []
  const recipes: Record<string, RecipeNodeData> = {}
  Object.setPrototypeOf(recipes, null)
  const selected = input.nodes.filter(node => node.selected)
  if (new Set(selected.map(node => node.id)).size !== selected.length)
    throw new Error('Duplicate selected node identity')
  const reviewed = selected.map(node => {
    if (node.type !== 'recipeNode') {
      skipped.push({ nodeId: node.id, reason: 'notRecipe' })
      return { id: node.id, type: node.type }
    }
    const original = input.recipes[node.id]
    const name = original?.machine_name || node.id
    try {
      if (!original) throw new Error('Missing authoritative recipe')
      const type = getRecipeTypeDefinition(original.recipe_type_id)
      const issue = modifierPlacementIssue(type.id, action.modifierId, 0)
      if (issue === 'incompatible') {
        skipped.push({ nodeId: node.id, reason: 'incompatible' })
        return { id: node.id, type: node.type, recipeType: type.id, reason: 'incompatible' }
      }
      if (issue) throw new Error(`Invalid modifier placement: ${action.modifierId} (${issue})`)
      if (
        original.active_modifiers?.some(instance => instance.definition_id === action.modifierId) ||
        type.default_modifiers.includes(action.modifierId)
      ) {
        skipped.push({ nodeId: node.id, reason: 'alreadyPresent' })
        return { id: node.id, type: node.type, recipeType: type.id, reason: 'alreadyPresent' }
      }
      // Public callers must supply the same resolved ports as the recipe store.
      // Otherwise store-level registry defaults could reinterpret a prepared addition.
      const originalPorts = [
        ...(original.base_inputs ?? original.inputs),
        ...(original.base_outputs ?? original.outputs),
        ...(original.base_utility_inputs ?? []),
        ...(original.base_utility_outputs ?? []),
      ]
      if (originalPorts.some(port => !port.unit))
        throw new Error('Original recipe requires explicit port units')
      let normalized: RecipeNodeData
      try {
        normalized = ensureRecipeDataShape(original)
        runModifierPipeline(normalized, input.environment)
      } catch (failure) {
        throw new Error(
          `Invalid original recipe: ${failure instanceof Error ? failure.message : String(failure)}`,
          { cause: failure },
        )
      }
      const instances = structuredClone(normalized.active_modifiers ?? [])
      const used = new Set(instances.map(instance => instance.instance_id))
      let ordinal = 0
      while (used.has(`batch:${action.modifierId}:${ordinal}`)) ordinal++
      const addition: ActiveModifier = {
        instance_id: `batch:${action.modifierId}:${ordinal}`,
        definition_id: action.modifierId,
        uiState: structuredClone(action.state),
      }
      const candidate = {
        ...structuredClone(original),
        active_modifiers:
          action.position === 'start' ? [addition, ...instances] : [...instances, addition],
      }
      try {
        runModifierPipeline(candidate, input.environment)
      } catch (failure) {
        throw new Error(
          `Invalid modifier addition: ${failure instanceof Error ? failure.message : String(failure)}`,
          { cause: failure },
        )
      }
      recipes[node.id] = candidate
      targets.push({ nodeId: node.id, name, instanceId: addition.instance_id })
      const definitions = [
        ...new Set(candidate.active_modifiers.map(instance => instance.definition_id)),
      ].map(id => {
        const definition = requireModifierById(id)
        return {
          id,
          version: definition.version,
          apiVersion: definition.apiVersion,
          after: definition.after,
          requires: definition.requires,
          compatible: definition.compatible_recipe_types,
          max: definition.max_placements,
        }
      })
      return {
        id: node.id,
        type: node.type,
        recipe: recipeBaseline(original),
        typeVersion: type.version,
        definitions,
      }
    } catch (failure) {
      throw new Error(
        `${name} (${node.id}): ${failure instanceof Error ? failure.message : String(failure)}`,
        { cause: failure },
      )
    }
  })
  const selectedEdgeIds = input.edges.filter(edge => edge.selected).map(edge => edge.id)
  const baseline = documentKey({
    action,
    selected: reviewed.sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...selectedEdgeIds].sort(),
    environment: input.environment,
  })
  const preview: ModifierAdditionBatchPreview = {
    action,
    targets,
    skipped,
    selectedEdgeIds,
    baseline,
  }
  return { preview, recipes }
}

/** Review selected recipes without changing any input or silently repairing invalid sequences.
 * @param input - Explicit authoritative inputs.
 * @param action - Requested insertion.
 * @returns Detached preview; invalid applicable candidates throw with their node identity.
 */
export function captureModifierAdditionBatch(
  input: ModifierAdditionBatchInput,
  action: ModifierAdditionAction,
): ModifierAdditionBatchPreview {
  return inspect(input, action).preview
}

/** Recheck scope and prepare every candidate before a single application transaction.
 * @param preview - Accepted preview and action.
 * @param current - Fresh document inputs.
 * @returns Validated target replacements or an atomic refusal.
 */
export function prepareModifierAdditionBatch(
  preview: ModifierAdditionBatchPreview,
  current: ModifierAdditionBatchInput,
): ModifierAdditionBatchResult {
  try {
    const fresh = inspect(current, preview.action)
    if (fresh.preview.baseline !== preview.baseline)
      return {
        ok: false,
        reason: 'stale',
        message: 'Selected recipes, modifier settings or units changed',
      }
    if (!fresh.preview.targets.length)
      return { ok: false, reason: 'invalid', message: 'No eligible recipe selected' }
    return { ok: true, recipes: fresh.recipes, changed: true }
  } catch (failure) {
    return {
      ok: false,
      reason: 'invalid',
      message: failure instanceof Error ? failure.message : String(failure),
    }
  }
}
