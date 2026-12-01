import type { RecipeModifierDefinition } from './modifier.types'
import { baseChassisEfficiencyModifier } from './modifiers/baseChassisEfficiency'
import { chanceOutputModifier } from './modifiers/chanceOutput'
import { gtOverclockerModifier } from './modifiers/gregtech/gtOverclocker'
import { gtParallelModifier } from './modifiers/gregtech/gtParallel'
import { gtProbabilityOutputModifier } from './modifiers/gregtech/gtProbabilityOutput'
import { energyMultiplierModifier } from './modifiers/gregtech/energyMultiplier'
import { timeMultiplierModifier } from './modifiers/timeMultiplier'

/**
 * Central registry mapping modifier IDs to their {@link RecipeModifierDefinition} definitions.
 * These statically imported built-ins are internal code, not an external plugin loading boundary.
 */
export const modifierRegistry: Record<string, RecipeModifierDefinition> = {
  [baseChassisEfficiencyModifier.id]: baseChassisEfficiencyModifier,
  [chanceOutputModifier.id]: chanceOutputModifier,
  [gtOverclockerModifier.id]: gtOverclockerModifier,
  [gtParallelModifier.id]: gtParallelModifier,
  [gtProbabilityOutputModifier.id]: gtProbabilityOutputModifier,
  [energyMultiplierModifier.id]: energyMultiplierModifier,
  [timeMultiplierModifier.id]: timeMultiplierModifier,
}

/**
 * Get all registered modifiers as an array.
 *
 * @returns An array of all {@link RecipeModifierDefinition} instances in the registry.
 */
export function listModifiers(): RecipeModifierDefinition[] {
  return Object.values(modifierRegistry)
}

/**
 * Look up a modifier by its unique ID.
 *
 * @param modifierId - The unique identifier of the modifier to find.
 * @returns The matching {@link RecipeModifierDefinition} or `null` if not found.
 */
export function getModifierById(modifierId: string): RecipeModifierDefinition | null {
  return Object.hasOwn(modifierRegistry, modifierId) ? (modifierRegistry[modifierId] ?? null) : null
}

/** Resolve an ID when the caller needs a registered definition to proceed.
 * @param modifierId - Requested modifier identity.
 * @returns The registered definition.
 * @throws Error if the registry has no such entry.
 */
export function requireModifierById(modifierId: string): RecipeModifierDefinition {
  const definition = getModifierById(modifierId)
  if (!definition) throw new Error(`Unknown modifier: ${modifierId}`)
  return definition
}
