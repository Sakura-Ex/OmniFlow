import type { RecipeNodeData } from '@/common/types/recipe'
import type { Resource, UtilityOverrides } from '@/common/types/resource'
import { deriveRecipeTypeUtilities, getRecipeTypeDefinition } from '@/data/recipeTypes'

/** Enforce the type's editable surface for both imports and editor submissions.
 * @param data - Recipe with a validated type reference.
 * @param port - Generated port baseline.
 * @param patch - Proposed differences from the baseline.
 * @param preserveExplicit - Retain allowed explicit values even when they currently equal defaults.
 * @returns Only permitted, meaningful instance overrides.
 */
function validateOverrides(
  data: RecipeNodeData,
  port: Resource,
  patch: Partial<Resource>,
  preserveExplicit = false,
): UtilityOverrides {
  const definition = getRecipeTypeDefinition(data.recipe_type_id).fixed_utilities[
    port._uid!.slice('utility-'.length)
  ]
  const editable = new Set<string>(definition.editable_fields ?? [])
  const defaults: Record<string, unknown> = {
    is_utility_output: definition.io === 'output',
    routing_locked: false,
    consumable: true,
    probability: 1,
  }
  const result: Partial<Resource> = {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    const expected = port[key] ?? defaults[key]
    if (
      JSON.stringify(value) === JSON.stringify(expected) &&
      !(preserveExplicit && editable.has(key))
    )
      continue
    if (!editable.has(key)) throw new Error(`Fixed recipe type port field: ${port._uid}.${key}`)
    result[key] = value
  }
  return result
}

/** Capture only explicit differences from recipeType defaults at the editing boundary.
 * @param input - Recipe whose utility arrays contain user edits.
 * @returns A recipe with independently persisted utility overrides.
 */
export function captureRecipeTypeUtilityOverrides(input: RecipeNodeData): RecipeNodeData {
  const definition = getRecipeTypeDefinition(input.recipe_type_id)
  const data = {
    ...input,
    recipe_type_parameters: definition.parseParameters(input.recipe_type_parameters ?? {}),
  }
  const defaults = deriveRecipeTypeUtilities(
    data.recipe_type_id!,
    data.recipe_type_parameters ?? {},
  )
  const overrides: NonNullable<RecipeNodeData['recipe_type_utility_overrides']> = {}
  for (const [generated, existing] of [
    [defaults.utilityInputs, data.base_utility_inputs ?? data.base_inputs ?? data.inputs],
    [defaults.utilityOutputs, data.base_utility_outputs ?? []],
  ] as const) {
    const consumed = new Set<Resource>()
    for (const port of generated) {
      const match =
        existing.find(candidate => !consumed.has(candidate) && candidate._uid === port._uid) ??
        existing.find(
          candidate => !consumed.has(candidate) && candidate.utility_type === port.utility_type,
        )
      if (!match) continue
      consumed.add(match)
      const explicit = data.recipe_type_utility_overrides?.[port._uid!] ?? {}
      const patch = Object.fromEntries(
        Object.entries(match).filter(
          ([key, value]) =>
            !['portId', '_uid'].includes(key) &&
            value !== undefined &&
            (Object.hasOwn(explicit, key) || JSON.stringify(value) !== JSON.stringify(port[key])),
        ),
      )
      const override = validateOverrides(data, port, patch, true)
      if (Object.keys(override).length > 0) overrides[port._uid!] = override
    }
  }
  return { ...data, recipe_type_utility_overrides: overrides }
}

/** Expand utilities from parameters and explicit overrides without reusing cached amounts.
 * @param input - Current recipe needing override capture.
 * @returns Material inputs, generated/custom utilities and canonical overrides.
 */
export function resolveRecipeTypeUtilities(input: RecipeNodeData) {
  const data =
    input.recipe_type_utility_overrides === undefined
      ? captureRecipeTypeUtilityOverrides(input)
      : input
  const defaults = deriveRecipeTypeUtilities(
    data.recipe_type_id!,
    data.recipe_type_parameters ?? {},
  )
  const knownKeys = new Set(
    [...defaults.utilityInputs, ...defaults.utilityOutputs].map(port => port._uid!),
  )
  const knownTypes = new Set(
    [...defaults.utilityInputs, ...defaults.utilityOutputs].map(port => port.utility_type!),
  )
  const isReserved = (port: Resource) =>
    knownKeys.has(port._uid ?? '') || knownTypes.has(port.utility_type ?? '')
  const rawInputs = data.base_inputs ?? data.inputs
  for (const port of rawInputs) {
    if (isReserved(port)) {
      throw new Error(`Misplaced recipe type port: ${port._uid ?? port.utility_type}`)
    }
  }
  for (const port of data.base_outputs ?? data.outputs) {
    if (isReserved(port))
      throw new Error(`Misplaced recipe type port: ${port._uid ?? port.utility_type}`)
  }
  for (const key of Object.keys(data.recipe_type_utility_overrides ?? {})) {
    if (!knownKeys.has(key)) throw new Error(`Unknown recipeType utility override: ${key}`)
  }
  const merge = (generated: Resource[], existing: Resource[]) => {
    const consumed = new Set<Resource>()
    const result = generated.map(port => {
      const match =
        existing.find(candidate => !consumed.has(candidate) && candidate._uid === port._uid) ??
        existing.find(
          candidate =>
            !consumed.has(candidate) &&
            !knownKeys.has(candidate._uid ?? '') &&
            candidate.utility_type === port.utility_type,
        )
      if (match) consumed.add(match)
      if (match) {
        const { portId, _uid, ...fields } = match
        void portId
        void _uid
        validateOverrides(data, port, fields)
      }
      const overrides = validateOverrides(
        data,
        port,
        data.recipe_type_utility_overrides?.[port._uid!] ?? {},
        true,
      )
      return { ...port, ...overrides, portId: match?.portId, _uid: port._uid }
    })
    const custom = existing.filter(port => !consumed.has(port))
    for (const port of custom) {
      if (isReserved(port)) {
        throw new Error(
          `Duplicate or misplaced recipe type port: ${port._uid ?? port.utility_type}`,
        )
      }
    }
    return [...result, ...custom]
  }
  return {
    materials: rawInputs,
    utilityInputs: merge(defaults.utilityInputs, data.base_utility_inputs ?? []),
    utilityOutputs: merge(defaults.utilityOutputs, data.base_utility_outputs ?? []),
    overrides: data.recipe_type_utility_overrides,
  }
}
