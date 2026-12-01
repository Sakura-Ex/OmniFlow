import type { RecipeTypeDefinition, Resource, UtilityDef } from '@/common/types/resource'
import { customGenericRecipeType } from './customGeneric'
import { fluidNetworkedRecipeType } from './fluidNetworked'
import { gtElectricRecipeType } from './gtElectric'
import { getId, getCategory } from '@/common/utils/resourceId'

/** @description Registry of all registered machine recipeTypes, keyed by their ID. */
export const recipeTypeRegistry: Record<string, RecipeTypeDefinition> = {
  [customGenericRecipeType.id]: customGenericRecipeType,
  [gtElectricRecipeType.id]: gtElectricRecipeType,
  [fluidNetworkedRecipeType.id]: fluidNetworkedRecipeType,
}

/** @description Flat array of all registered machine recipeTypes. */
export const recipeTypes: RecipeTypeDefinition[] = Object.values(recipeTypeRegistry)

/** A generated utility with its recipe-type-local identity and utility type. */
export type FixedUtilityPort = Resource & { _uid: string; utility_type: string }

/** A generated port and the declaration that owns its editable fields. */
export interface FixedUtility {
  port: FixedUtilityPort
  definition: UtilityDef
}

/** Resolve a declared recipeType; unknown identities remain visible errors.
 * @param recipeTypeId - Explicit registered identity.
 * @returns The registered pure definition.
 */
export function getRecipeTypeDefinition(recipeTypeId?: string | null): RecipeTypeDefinition {
  const definition =
    recipeTypeId && Object.hasOwn(recipeTypeRegistry, recipeTypeId)
      ? recipeTypeRegistry[recipeTypeId]
      : undefined
  if (!definition) throw new Error('Unknown recipe type: ' + (recipeTypeId ?? '(missing)'))
  return definition
}

/** Derive fixed utilities exclusively from a validated recipeType parameter set.
 * @param recipeTypeId - Explicit recipeType identity.
 * @param input - RecipeType-owned parameters.
 * @returns Generated input and output utilities with stable local identities.
 */
export function deriveRecipeTypeUtilities(recipeTypeId: string, input: Record<string, unknown>) {
  const { utilityInputs, utilityOutputs } = deriveFixedUtilities(
    getRecipeTypeDefinition(recipeTypeId),
    input,
  )
  return {
    utilityInputs: utilityInputs.map(({ port }) => port),
    utilityOutputs: utilityOutputs.map(({ port }) => port),
  }
}

/** Generate fixed ports alongside their owning definitions.
 * @param recipeType - Resolved recipe type.
 * @param input - RecipeType-owned parameters.
 * @returns Generated input and output utilities with their declarations.
 */
export function deriveFixedUtilities(
  recipeType: RecipeTypeDefinition,
  input: Record<string, unknown>,
) {
  const parameters = recipeType.parseParameters(input)
  const utilityInputs: FixedUtility[] = [],
    utilityOutputs: FixedUtility[] = []
  for (const [utilityId, def] of Object.entries(recipeType.fixed_utilities)) {
    const resourceId = def.resource_id ?? (def.type.includes(':') ? getId(def.type) : utilityId)
    const parameter = def.parameter_key ? parameters[def.parameter_key] : undefined
    const port: FixedUtilityPort = {
      scaling: def.scaling,
      category: def.type.includes(':') ? getCategory(def.type) : def.type,
      id: resourceId,
      amount: typeof parameter === 'number' ? parameter : 0,
      time_base: def.time_base ?? 'per_cycle',
      _uid: 'utility-' + utilityId,
      is_utility: true,
      utility_type: def.type,
      amount_mutable: def.editable_fields?.includes('amount') ?? false,
      routing_mode: def.routing_mode,
      routing_locked: !def.editable_fields?.includes('routing_mode'),
    }
    const utility = { port, definition: def }
    if (def.io === 'output') utilityOutputs.push(utility)
    else utilityInputs.push(utility)
  }
  return { utilityInputs, utilityOutputs }
}

/**
 * Finds the matching utility definition for a given resource and recipeType.
 *
 * @param resource    The resource to look up (must have `is_utility === true`).
 * @param recipeTypeId The recipeType ID to search within.
 * @returns The matching {@link UtilityDef}, or `null` if not found.
 */
export function getUtilityDefForResource(
  resource: Resource,
  recipeTypeId: string,
): UtilityDef | null {
  const key = resource._uid?.startsWith('utility-')
    ? resource._uid.slice('utility-'.length)
    : undefined
  const definitions = getRecipeTypeDefinition(recipeTypeId).fixed_utilities
  const definition = key && Object.hasOwn(definitions, key) ? definitions[key] : undefined
  return definition ?? null
}
