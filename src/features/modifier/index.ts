/** Core modifier type definitions. */
export type { ModifierUIConfig, ModifierUIControlType, RecipeModifierDefinition, PipelineContext } from './modifier.types'
/** GregTech-specific voltage tier and energy hatch data types. */
export type { GtVoltageTier, GtEnergyHatch } from './modifiers/gregtech/gtPower'

/** GregTech overclocker: voltage tier constants, evaluation logic, hatch utilities, and the modifier definition. */
export {
  GT_VOLTAGE_TIERS,
  computePowerPool,
  normalizeGtHatches,
  toGtHatches,
  toFiniteNumber,
} from './modifiers/gregtech/gtPower'
export { evaluateGtOverclock, gtOverclockerModifier } from './modifiers/gregtech/gtOverclocker'

/** GregTech parallel processing modifier and evaluation function. */
export { gtParallelModifier, evaluateGtParallel } from './modifiers/gregtech/gtParallel'
/** GregTech probability output boost modifier. */
export { gtProbabilityOutputModifier } from './modifiers/gregtech/gtProbabilityOutput'
/** GT energy multiplier modifier (scales GT EU consumption). */
export { energyMultiplierModifier } from './modifiers/gregtech/energyMultiplier'
/** Generic time multiplier modifier (scales recipe duration). */
export { timeMultiplierModifier } from './modifiers/timeMultiplier'
/** Base chassis efficiency modifier (scales all resource amounts and duration). */
export { baseChassisEfficiencyModifier } from './modifiers/baseChassisEfficiency'
/** Chance output modifier (applies probability to specific output resources). */
export { chanceOutputModifier } from './modifiers/chanceOutput'

/** Modifier registry and lookup utilities. */
export { modifierRegistry, listModifiers, getModifierById } from './modifier.registry'
/** Modifier state utilities: default state creation and schema patching. */
export { createDefaultModifierState, patchModifierSchemaWithNodeResources } from './modifier.state'
/** Recipe data normalization and pipeline entry point. */
export { ensureRecipeDataShape, toResource } from './modifier.normalize'
/** Modifier pipeline execution, rate normalisation, and backend flattening. */
export { runModifierPipeline, flattenForBackend, normalizeRate } from './modifier.pipeline'
