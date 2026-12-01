import { assertResourceCategory, buildResourceId } from '@/common/utils/resourceId'
import { validateRecipeResourceCategories } from '@/common/utils/recipeResources'
import { multiplyFinite, sumFinite } from '@/common/numeric/finiteArithmetic'
import { recipeTypeRegistry } from '@/data/recipeTypes'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { Resource, ComputedNodePayload } from '@/common/types/resource'
import type { UnitSnapshot } from '@/common/types/units'
import type { ModifierTrace } from '@/common/types/computation'
import type { PipelineContext, RuntimeUtilityResource } from './modifier.types'
import { ensureRecipeDataShape } from './modifier.normalize'
import { requireModifierById, modifierRegistry } from './modifier.registry'
import { validateModifierSequence, validateModifierState } from './modifier.validation'
import { UnitEnvironment, positive, finite } from '@/common/units/UnitSystem'
import { DEFAULT_UNIT_ENVIRONMENT, defaultResourceUnit } from '@/common/units/defaults'
import { portIdentity } from '@/common/utils/ports'
export { ensureRecipeDataShape }

/** Final pipeline resource with canonical quantity before rate/consumption normalization. */
export interface PipelineResource extends Resource {
  quantity_amount: number
  is_utility: boolean
}

/** Runtime pipeline output; legacy computed caches retain their broader shared contract. */
export interface ModifierPipelinePayload extends ComputedNodePayload {
  recipe_inputs: PipelineResource[]
  recipe_outputs: PipelineResource[]
  utility_inputs: PipelineResource[]
  utility_outputs: PipelineResource[]
  final_ports: { port: PipelineResource; direction: 'input' | 'output' }[]
}

/** Node-local conversion evidence, completed with node identity by the compiler. */
export class ResourceConversionError extends Error {
  readonly portId: string
  readonly resourceId: string

  /** Preserve the original failure and the shaped resource's stable identity.
   * @param resource - Resource whose conversion failed.
   * @param cause - Original conversion failure.
   */
  constructor(resource: Resource, cause: unknown) {
    const portId = portIdentity(resource)
    const resourceId = buildResourceId(resource.category, resource.id)
    super(
      `Resource ${JSON.stringify(resourceId)} at port ${JSON.stringify(portId)}: ${String(cause)}`,
      { cause },
    )
    this.name = 'ResourceConversionError'
    this.portId = portId
    this.resourceId = resourceId
  }
}

/** Attach resource identity only at the resource conversion boundary.
 * @param resource - Shaped resource with persistent port identity.
 * @param convert - Numeric/unit conversion to perform.
 * @returns Converted value.
 */
function withResourceConversionContext<T>(resource: Resource, convert: () => T): T {
  try {
    return convert()
  } catch (cause) {
    throw new ResourceConversionError(resource, cause)
  }
}

/**
 * Freeze snapshots so modifiers cannot change their input or shared configuration.
 * @returns The recursively frozen input value.
 * @param value - Input snapshot or configuration to freeze.
 */
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

/**
 * Complete cache identity includes recipe, environment, definitions and plugin versions.
 * @returns Cache identity for physical inputs, environment and plugin versions.
 * @param data - Editable recipe snapshot.
 * @param environment - Serializable environment, definitions and prefixes.
 */
export function computationKey(data: RecipeNodeData, environment: UnitSnapshot): string {
  const { _computed, ...recipe } = data
  void _computed
  const definition = recipeTypeRegistry[data.recipe_type_id ?? '']
  return JSON.stringify(
    [
      recipe,
      environment,
      definition ? [definition.id, definition.version] : null,
      Object.values(modifierRegistry).map(m => [m.id, m.apiVersion, m.version]),
    ],
    (key: string, value: unknown) => (key === 'displayUnit' ? undefined : value),
  )
}

/**
 * Convert editing intent once and apply production probability separately.
 * @returns Canonical per-second rate with production probability applied once.
 * @param res - Resource amount, production probability and input unit.
 * @param duration - Finite positive cycle duration in seconds.
 * @param units - Explicit unit system for the captured environment.
 */
export function normalizeRate(
  res: Resource,
  duration: number,
  units = DEFAULT_UNIT_ENVIRONMENT.units,
): number {
  positive(duration)
  finite(res.amount)
  const probability = finite(res.probability ?? 1)
  if (res.amount < 0 || probability < 0 || probability > 1)
    throw new Error('Invalid resource amount/probability')
  const rate = units.toRate(
    res.amount,
    res.unit ?? defaultResourceUnit(res.category, res.id),
    res.time_base ?? 'per_cycle',
    duration,
  )
  return res.consumable === false
    ? 0
    : multiplyFinite(rate, probability, `Resource ${res.id} probability`)
}

/**
 * Compile final ports, eligibility, occupancy and trace using one explicit environment.
 * @returns Deterministic final ports, eligibility, occupancy and step trace.
 * @param rawData - Editable recipe snapshot before shaping.
 * @param environment - Raw unit snapshot or the enclosing operation's validated environment.
 */
export function runModifierPipeline(
  rawData: RecipeNodeData,
  environment: UnitSnapshot | UnitEnvironment = DEFAULT_UNIT_ENVIRONMENT,
): ModifierPipelinePayload {
  const { units, snapshot } = UnitEnvironment.from(environment)
  validateRecipeResourceCategories(rawData)
  const normalized = ensureRecipeDataShape(rawData)
  // Resolve only runtime copies: custom utilities already default to per-cycle in
  // normalizeRate; type-generated utilities retain their declared base (e.g. GT ticks).
  // Keep shaped editing data untouched so cache identity and persistence stay stable.
  /**
   * Clone utility ports and interpret a missing time base as per cycle.
   * @param resources - Stored utility ports to prepare for modifier evaluation.
   * @returns Independent utility ports with explicit time bases.
   */
  const runtimeUtilities = (resources: readonly Resource[]): RuntimeUtilityResource[] =>
    structuredClone(resources).map(resource => ({
      ...resource,
      time_base: resource.time_base ?? 'per_cycle',
    }))
  const baseline = {
    recipeInputs: structuredClone(normalized.base_inputs),
    recipeOutputs: structuredClone(normalized.base_outputs),
    utilityInputs: runtimeUtilities(normalized.base_utility_inputs),
    utilityOutputs: runtimeUtilities(normalized.base_utility_outputs),
    durationSeconds: positive(normalized.base_duration_seconds),
  }
  let ctx: PipelineContext = {
    ...baseline,
    baseline,
    units,
    instanceId: '',
    actualParallel: 1,
    machineStopped: false,
    typeConfiguration: structuredClone(normalized.recipe_type_configuration),
  }
  const reasons: string[] = []
  const trace: ModifierTrace[] = []
  const instances = normalized.active_modifiers
  validateModifierSequence(instances)
  /**
   * Gather all recipe and utility ports for pipeline validation.
   * @param context - Modifier evaluation state.
   * @returns Input and output ports in recipe and utility order.
   */
  const ports = (context: PipelineContext) => [
    ...context.recipeInputs,
    ...context.recipeOutputs,
    ...context.utilityInputs,
    ...context.utilityOutputs,
  ]
  /**
   * Check the numerical range and unique port identities of an intermediate modifier state.
   * @param context - Current modifier evaluation state.
   * @throws Error for an invalid duration, parallel count, or port.
   */
  const validate = (context: PipelineContext) => {
    positive(context.durationSeconds)
    if (!Number.isSafeInteger(context.actualParallel) || context.actualParallel < 1)
      throw new Error('Invalid parallel count')
    const seen = new Set<string>()
    for (const port of ports(context)) {
      if (typeof port.category !== 'string' || !port.category.trim() || !port.id.trim())
        throw new Error('Resource category and ID must not be blank')
      assertResourceCategory(port.category)
      const id = portIdentity(port)
      if (seen.has(id)) throw new Error(`Duplicate final port: ${id}`)
      seen.add(id)
    }
  }
  // Validate editable/persisted input before a modifier can mask an invalid amount or probability.
  validate(ctx)
  for (const port of ports(ctx)) {
    withResourceConversionContext(port, () => normalizeRate(port, ctx.durationSeconds, units))
  }
  for (const inst of instances) {
    const modifier = requireModifierById(inst.definition_id)
    const before = ctx
    const beforeIds = ports(before).map(portIdentity)
    const state = freeze(structuredClone(inst.uiState))
    validateModifierState(modifier, state)
    const effect = modifier.evaluate(freeze({ ...ctx, instanceId: inst.instance_id }), state)
    const { reason, ...changes } = effect
    ctx = {
      ...ctx,
      ...changes,
      machineStopped: ctx.machineStopped || Boolean(effect.machineStopped),
    }
    const originalIds = ports({ ...ctx, ...baseline }).map(portIdentity)
    for (const port of ports(ctx)) {
      const id = portIdentity(port)
      if (
        !beforeIds.includes(id) &&
        !originalIds.includes(id) &&
        !id.startsWith(`dynamic:${inst.instance_id}:`)
      ) {
        throw new Error(`New port ${id} must use dynamic:${inst.instance_id}:<stable-local-key>`)
      }
    }
    if (effect.machineStopped) reasons.push(reason ?? `${modifier.id}: machine stopped`)
    const afterIds = ports(ctx).map(portIdentity)
    trace.push({
      instanceId: inst.instance_id,
      definitionId: modifier.id,
      version: modifier.version,
      durationBefore: before.durationSeconds,
      durationAfter: ctx.durationSeconds,
      addedPorts: afterIds.filter(id => !beforeIds.includes(id)),
      removedPorts: beforeIds.filter(id => !afterIds.includes(id)),
      reason,
    })
  }
  // Built-in effects are typed internal values. Validate the completed ports once;
  // their numeric/unit checks belong to the final conversion below, not every step.
  validate(ctx)
  const dur = positive(ctx.durationSeconds)
  /**
   * Attach canonical quantity amounts for units used in recipe aggregation.
   * @param resources - Evaluated ports to convert.
   * @returns Ports with quantities scaled to their registry base units.
   */
  const toNormalized = (resources: readonly Resource[]): PipelineResource[] =>
    resources.map(res =>
      withResourceConversionContext(res, () => ({
        ...res,
        quantity_amount: multiplyFinite(
          res.amount,
          units.registry.normalize(res.unit ?? defaultResourceUnit(res.category, res.id)).scale,
          `Resource ${res.id} quantity`,
        ),
        amount: normalizeRate(res, dur, units),
        time_base: res.time_base ?? 'per_cycle',
        is_utility: Boolean(res.is_utility),
      })),
    )
  const recipe_inputs = toNormalized(ctx.recipeInputs)
  const recipe_outputs = toNormalized(ctx.recipeOutputs)
  const utility_inputs = toNormalized(ctx.utilityInputs)
  const utility_outputs = toNormalized(ctx.utilityOutputs)
  const typeEligibility = recipeTypeRegistry[normalized.recipe_type_id]?.evaluateEligibility?.(
    freeze(ctx),
  )
  if (typeEligibility) reasons.push(...typeEligibility.reasons)
  return {
    recipe_inputs,
    recipe_outputs,
    utility_inputs,
    utility_outputs,
    duration_seconds: dur,
    final_ports: [
      ...[...recipe_inputs, ...utility_inputs].map(port => ({ port, direction: 'input' as const })),
      ...[...recipe_outputs, ...utility_outputs].map(port => ({
        port,
        direction: 'output' as const,
      })),
    ],
    eligibility: { eligible: !ctx.machineStopped && (typeEligibility?.eligible ?? true), reasons },
    actual_parallel: ctx.actualParallel,
    bom_occupancy: [...ctx.recipeInputs, ...ctx.utilityInputs]
      .filter(r => r.consumable === false || r.probability === 0)
      .map(resource => ({
        resource,
        basis:
          resource.scaling === 'per_parallel_slot'
            ? 'per_parallel_slot'
            : resource.scaling === 'per_installed_machine'
              ? 'per_installed_machine'
              : 'per_running_machine',
        amount: resource.amount,
      })),
    trace,
    cache_key: computationKey(normalized, snapshot),
  }
}

/**
 * Resource summary only; routing must resolve each final port before aggregation.
 * @returns Resource-level summaries without routing information.
 * @param payload - Final compiled port and rate payload.
 */
export function flattenForBackend(payload: ComputedNodePayload): {
  inputs: Record<string, number>
  outputs: Record<string, number>
} {
  const inputs: Record<string, number[]> = {}
  const outputs: Record<string, number[]> = {}
  for (const { port, direction } of payload.final_ports) {
    const target = direction === 'input' ? inputs : outputs
    const key = buildResourceId(port.category, port.id)
    ;(target[key] ??= []).push(port.amount)
  }
  /**
   * Sum finite quantities for each resource separately.
   * @param groups - Quantity terms grouped by resource key.
   * @returns Totals keyed by resource identity.
   */
  const aggregate = (groups: Record<string, number[]>) =>
    Object.fromEntries(
      Object.entries(groups).map(([key, terms]) => [
        key,
        sumFinite(terms, `Resource ${key} summary`),
      ]),
    )
  return { inputs: aggregate(inputs), outputs: aggregate(outputs) }
}

/**
 * Preview invalid drafts without presenting them as runnable calculation inputs.
 * @returns Compiled preview, or an explicitly ineligible invalid draft.
 * @param data - Editable recipe snapshot.
 * @param environment - Serializable environment, definitions and prefixes.
 */
export function previewModifierPipeline(
  data: RecipeNodeData,
  environment: UnitSnapshot,
): ModifierPipelinePayload {
  try {
    return runModifierPipeline(data, environment)
  } catch (error) {
    const reasons = [error instanceof Error ? error.message : String(error)]
    return {
      recipe_inputs: [],
      recipe_outputs: [],
      utility_inputs: [],
      utility_outputs: [],
      duration_seconds: data.duration_seconds,
      final_ports: [],
      eligibility: { eligible: false, reasons },
      actual_parallel: 1,
      bom_occupancy: [],
      trace: [],
      cache_key: computationKey(data, environment),
    }
  }
}
