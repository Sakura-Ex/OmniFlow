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
  return modifierRegistry[modifierId] ?? null
}
