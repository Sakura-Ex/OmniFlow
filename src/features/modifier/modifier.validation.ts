import type { ActiveModifier } from '@/common/types/recipe'
import { getModifierById } from './modifier.registry'

/** A placement refusal shared by editor choices and normalization. */
export type ModifierPlacementIssue = 'unknown' | 'incompatible' | 'invalidLimit' | 'limit'

/** Check one placement without completing an unfinished recipe draft.
 * @param recipeTypeId - Declared recipe type.
 * @param modifierId - Definition to add.
 * @param existingCount - Instances of this definition already present.
 * @returns Refusal reason, or null for an allowed placement.
 */
export function modifierPlacementIssue(recipeTypeId: string, modifierId: string, existingCount: number): ModifierPlacementIssue | null {
  const definition = getModifierById(modifierId)
  if (!definition) return 'unknown'
  if (definition.compatible_recipe_types?.length && !definition.compatible_recipe_types.includes(recipeTypeId)) return 'incompatible'
  const limit = definition.max_placements ?? 1
  if (!Number.isSafeInteger(limit) || limit < 1) return 'invalidLimit'
  return existingCount >= limit ? 'limit' : null
}

/** Validate placements without filtering, sorting or supplementing the sequence.
 * @param recipeTypeId - Declared recipe type.
 * @param instances - Exact modifier sequence.
 */
export function validateModifierPlacements(recipeTypeId: string, instances: readonly ActiveModifier[]): void {
  const counts = new Map<string, number>()
  const messages = { unknown: 'Unknown modifier', incompatible: 'Incompatible modifier', invalidLimit: 'Invalid modifier placement limit', limit: 'Too many modifier placements' }
  for (const instance of instances) {
    const count = counts.get(instance.definition_id) ?? 0
    const issue = modifierPlacementIssue(recipeTypeId, instance.definition_id, count)
    if (issue) throw new Error(`${messages[issue]}: ${instance.definition_id}`)
    counts.set(instance.definition_id, count + 1)
  }
}

/** Validate order and identities exactly as declared, without adding dependencies.
 * @param instances - Complete sequence, including type defaults.
 */
export function validateModifierSequence(instances: readonly ActiveModifier[]): void {
  if (new Set(instances.map(instance => instance.instance_id)).size !== instances.length) throw new Error('Duplicate modifier instance identity')
  const positions = new Map(instances.map((instance, index) => [instance.definition_id, index]))
  for (const [index, instance] of instances.entries()) {
    const definition = getModifierById(instance.definition_id)
    if (!definition || definition.apiVersion !== 2 || !Number.isSafeInteger(definition.version) || definition.version < 1) throw new Error(`Unsupported modifier: ${instance.definition_id}`)
    for (const dependency of definition.requires ?? []) {
      if (!positions.has(dependency)) throw new Error(`${definition.id} requires ${dependency}`)
    }
    for (const dependency of [...definition.after ?? [], ...definition.requires ?? []]) {
      if (!getModifierById(dependency)) throw new Error(`Unknown modifier dependency: ${dependency}`)
      const position = positions.get(dependency)
      if (position !== undefined && position >= index) throw new Error(`${definition.id} must run after ${dependency}`)
    }
  }
}
