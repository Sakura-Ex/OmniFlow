import { resolveRecipeTypeUtilities } from './recipeTypeUtilities'
import type { RecipeNodeData, RecipePort, ActiveModifier } from '@/common/types/recipe'
import type { Resource, ResourceCategory, RoutingMode } from '@/common/types/resource'
import { createDefaultModifierState } from './modifier.state'
import { validateModifierPlacements } from './modifier.validation'
import { getRecipeTypeDefinition } from '@/data/recipeTypes'
import { identifyPorts } from '@/common/utils/ports'

/**
 * Normalise the duration from a recipe node, preferring `base_duration_seconds` and falling back to `duration_seconds`.
 * @param data - The recipe node data.
 * @returns A non-negative duration in seconds.
 */
function normalizeDurationSeconds(data: RecipeNodeData): number {
  if (typeof data.base_duration_seconds === 'number') return data.base_duration_seconds
  if (typeof data.duration_seconds === 'number') return data.duration_seconds
  return 0
}

/**
 * Coerce a raw value into a valid resource category string.
 * @param raw - The raw category value.
 * @returns A category string, defaulting to `'item'`.
 */
function normalizeCategory(raw: unknown): ResourceCategory {
  if (typeof raw === 'string' && raw.length > 0) return raw
  return 'item'
}

/**
 * Preserve numeric input so invalid amounts fail compilation explicitly.
 * @param raw - The raw amount value.
 * @returns Numeric input, including invalid values for later validation.
 */
function normalizeAmount(raw: unknown): number {
  const amount = Number(raw)
  return amount
}

/**
 * Normalize a partial port or resource object into a fully-shaped {@link Resource}.
 *
 * Fills in defaults for `category`, `amount`, `routing_mode`, and other optional fields.
 *
 * @param port - A partial resource or recipe port object.
 * @returns A fully-typed {@link Resource} with sensible defaults for missing fields.
 */
export function toResource(port: Partial<RecipePort> | Partial<Resource>): Resource {
  const routingRaw = (port as Partial<Resource>).routing_mode
  const routing_mode: RoutingMode = routingRaw === 'global' ? 'global' : 'wired'

  return {
    portId: port.portId,
    unit: port.unit,
    displayUnit: port.displayUnit,
    occupancy_basis: port.occupancy_basis,
    scaling: port.scaling ?? (port.occupancy_basis === 'per_parallel_slot' ? 'per_parallel_slot' : undefined),
    category: normalizeCategory((port as Partial<Resource>).category),
    id: String((port as Partial<Resource>).id ?? ''),
    amount: normalizeAmount((port as Partial<Resource>).amount),
    time_base: (port as Partial<Resource>).time_base,
    consumable: typeof (port as Partial<Resource>).consumable === 'boolean' ? (port as Partial<Resource>).consumable : undefined,
    probability: typeof (port as Partial<Resource>).probability === 'number' ? (port as Partial<Resource>).probability : undefined,
    routing_mode,
    routing_locked: Boolean((port as Partial<Resource>).routing_locked),
    is_utility: Boolean((port as Partial<Resource>).is_utility),
    utility_type: typeof (port as Partial<Resource>).utility_type === 'string' ? (port as Partial<Resource>).utility_type : undefined,
    amount_mutable: typeof (port as Partial<Resource>).amount_mutable === 'boolean' ? (port as Partial<Resource>).amount_mutable : undefined,
    _uid: typeof (port as Partial<Resource>)._uid === 'string' ? (port as Partial<Resource>)._uid : undefined,
  }
}

/**
 * Normalize raw recipe node data into a complete, well-shaped {@link RecipeNodeData}.
 *
 * Responsibilities:
 * - Resolves `base_inputs` / `base_outputs` from editable `inputs` / `outputs` fields.
 * - Applies the machine recipeType to derive utility inputs/outputs.
 * - Injects default modifiers from the recipeType.
 * - Rejects unknown, incompatible or excessive modifier placements.
 * - Resolves hardware specs from recipeType traits and user overrides.
 *
 * @param input - The raw recipe node data, using the current recipe contract.
 * @returns A fully-normalized {@link RecipeNodeData} ready for the modifier pipeline.
 */
export function ensureRecipeDataShape(input: RecipeNodeData): RecipeNodeData & {
  base_inputs: Resource[]
  base_outputs: Resource[]
  base_utility_inputs: Resource[]
  base_utility_outputs: Resource[]
  active_modifiers: ActiveModifier[]
} {
  const definition = getRecipeTypeDefinition(input.recipe_type_id)
  const data = { ...input, recipe_type_parameters: definition.parseParameters(input.recipe_type_parameters ?? {}) }
  const baseInputsRaw = (data.base_inputs ?? data.inputs) ?? []
  const baseOutputsRaw = (data.base_outputs ?? data.outputs) ?? []
  const recipe_type_id = data.recipe_type_id!

  const utilities = resolveRecipeTypeUtilities({ ...data, base_inputs: baseInputsRaw.map(toResource) })
  const base_inputs = utilities.materials
  const base_utility_inputs = utilities.utilityInputs
  const base_utility_outputs = utilities.utilityOutputs
  const base_outputs = baseOutputsRaw.map(toResource).map((entry) => ({
    ...entry,
    routing_mode: (entry.routing_mode === 'global' ? 'global' : 'wired') as RoutingMode,
    routing_locked: Boolean(entry.routing_locked),
  }))
  const base_duration_seconds = normalizeDurationSeconds(data)
  const recipeType = getRecipeTypeDefinition(recipe_type_id)

  const userModifiers: ActiveModifier[] = data.active_modifiers ?? []

  const userDefIds = new Set(userModifiers.map((m) => m.definition_id))
  const missingDefaults = (recipeType.default_modifiers ?? [])
    .filter((d) => !userDefIds.has(d))
    .map((d) => ({
      instance_id: `default:${d}`,
      definition_id: d,
      uiState: createDefaultModifierState(d),
    }))
  const active_modifiers: ActiveModifier[] = [...userModifiers, ...missingDefaults]
  validateModifierPlacements(recipe_type_id, active_modifiers)

  const traits = recipeType.traits ?? {}
  const recipe_type_configuration: Record<string, unknown> = { ...data.recipe_type_configuration }
  for (const key of Object.keys(recipe_type_configuration)) {
    if (!Object.hasOwn(traits, key)) throw new Error(`Unknown recipe type configuration: ${key}`)
  }
  for (const [traitKey, traitDef] of Object.entries(traits)) {
    recipe_type_configuration[traitKey] = traitDef.parse(data.recipe_type_configuration?.[traitKey] === undefined ? structuredClone(traitDef.default) : data.recipe_type_configuration[traitKey])
  }

  const used = new Set<string>()
  return {
    ...data,
    recipe_type_id,
    recipe_type_utility_overrides: utilities.overrides,
    base_inputs: identifyPorts(base_inputs, 'input', used),
    base_outputs: identifyPorts(base_outputs, 'output', used),
    base_utility_inputs: identifyPorts(base_utility_inputs, 'utility-input', used),
    base_utility_outputs: identifyPorts(base_utility_outputs, 'utility-output', used),
    base_duration_seconds,
    duration_seconds: base_duration_seconds,
    active_modifiers,
    recipe_type_configuration,
  }
}
