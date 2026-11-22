import type { ActiveModifier } from '@/common/types/recipe'
import { errorMessage } from '@/common/utils/errorMessage'
import type { RecipeModifierDefinition } from './modifier.types'
import { getModifierById, requireModifierById } from './modifier.registry'

/** A placement refusal shared by editor choices and normalization. */
export type ModifierPlacementIssue = 'unknown' | 'incompatible' | 'invalidLimit' | 'limit'

/** Check one placement without completing an unfinished recipe draft.
 * @param recipeTypeId - Declared recipe type.
 * @param modifierId - Definition to add.
 * @param existingCount - Instances of this definition already present.
 * @returns Refusal reason, or null for an allowed placement.
 */
export function modifierPlacementIssue(
  recipeTypeId: string,
  modifierId: string,
  existingCount: number,
): ModifierPlacementIssue | null {
  const definition = getModifierById(modifierId)
  if (!definition) return 'unknown'
  if (
    definition.compatible_recipe_types?.length &&
    !definition.compatible_recipe_types.includes(recipeTypeId)
  )
    return 'incompatible'
  const limit = definition.max_placements ?? 1
  if (!Number.isSafeInteger(limit) || limit < 1) return 'invalidLimit'
  return existingCount >= limit ? 'limit' : null
}

/** Validate placements without filtering, sorting or supplementing the sequence.
 * @param recipeTypeId - Declared recipe type.
 * @param instances - Exact modifier sequence.
 */
export function validateModifierPlacements(
  recipeTypeId: string,
  instances: readonly ActiveModifier[],
): void {
  const counts = new Map<string, number>()
  const messages = {
    unknown: 'Unknown modifier',
    incompatible: 'Incompatible modifier',
    invalidLimit: 'Invalid modifier placement limit',
    limit: 'Too many modifier placements',
  }
  for (const instance of instances) {
    const count = counts.get(instance.definition_id) ?? 0
    const issue = modifierPlacementIssue(recipeTypeId, instance.definition_id, count)
    if (issue) throw new Error(`${messages[issue]}: ${instance.definition_id}`)
    counts.set(instance.definition_id, count + 1)
  }
}

/** Check the runtime version fields before invoking a modifier definition.
 * @param apiVersion - Evaluation protocol implemented by the definition.
 * @param version - Revision used for computation identity.
 * @returns Whether the definition implements the current protocol with a valid revision.
 */
function supportsModifierVersion(apiVersion: number, version: number): boolean {
  return apiVersion === 2 && Number.isSafeInteger(version) && version >= 1
}

/** Validate order and identities exactly as declared, without adding dependencies.
 * @param instances - Complete sequence, including type defaults.
 */
export function validateModifierSequence(instances: readonly ActiveModifier[]): void {
  if (new Set(instances.map(instance => instance.instance_id)).size !== instances.length)
    throw new Error('Duplicate modifier instance identity')
  const positions = new Map(instances.map((instance, index) => [instance.definition_id, index]))
  for (const [index, instance] of instances.entries()) {
    const definition = getModifierById(instance.definition_id)
    if (!definition || !supportsModifierVersion(definition.apiVersion, definition.version))
      throw new Error(`Unsupported modifier: ${instance.definition_id}`)
    for (const dependency of definition.requires ?? []) {
      if (!positions.has(dependency)) throw new Error(`${definition.id} requires ${dependency}`)
    }
    for (const dependency of [...(definition.after ?? []), ...(definition.requires ?? [])]) {
      if (!getModifierById(dependency))
        throw new Error(`Unknown modifier dependency: ${dependency}`)
      const position = positions.get(dependency)
      if (position !== undefined && position >= index)
        throw new Error(`${definition.id} must run after ${dependency}`)
    }
  }
}

/** Validate every instance at ingress without repairing, dropping or reordering the sequence.
 * @param instances - Exact modifier sequence from a document, editor draft or library entry.
 */
export function validateModifierInstances(instances: readonly ActiveModifier[]): void {
  for (const instance of instances) {
    const definition = requireModifierById(instance.definition_id)
    try {
      validateModifierState(definition, instance.uiState)
    } catch (cause) {
      throw new Error(
        `Invalid modifier state: ${instance.instance_id} (${instance.definition_id}): ${errorMessage(cause)}`,
        { cause },
      )
    }
  }
}

/** Validate declared modifier settings without rebuilding the recipe context.
 * @param definition - Modifier whose UI schema owns the parameter contract.
 * @param state - Persisted or editor state for this instance.
 */
export function validateModifierState(
  definition: RecipeModifierDefinition,
  state: Readonly<Record<string, unknown>>,
): void {
  for (const control of definition.ui_schema) {
    const raw = Object.hasOwn(state, control.key) ? state[control.key] : control.defaultValue
    if (control.type === 'toggle') {
      if (typeof raw !== 'boolean')
        throw new Error(`Invalid ${definition.id}.${control.key}: expected boolean`)
      continue
    }
    if (control.type === 'select') {
      const option = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : null
      if (option === null || (control.options?.length && !control.options.includes(option))) {
        throw new Error(`Invalid ${definition.id}.${control.key}: unsupported option`)
      }
      continue
    }
    const value =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim()
          ? Number(raw)
          : Number.NaN
    if (
      !Number.isFinite(value) ||
      (control.min !== undefined && value < control.min) ||
      (control.max !== undefined && value > control.max)
    ) {
      throw new Error(
        `Invalid ${definition.id}.${control.key}: expected a finite number in its declared range`,
      )
    }
  }
}
