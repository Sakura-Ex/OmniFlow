import { fixtureValue } from '../../../fixtures/assertions'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import type { RecipeNodeData } from '@/common/types/recipe'
import type {
  Resource,
  ComputedNodePayload,
  NormalizedResource,
  TimeBase,
} from '@/common/types/resource'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { modifierRegistry } from './modifier.registry'
import {
  runModifierPipeline,
  flattenForBackend,
  computationKey,
  previewModifierPipeline,
} from './modifier.pipeline'
import { ensureRecipeDataShape } from './modifier.normalize'
import { changeRecipeType } from './recipeTypeTransition'
import {
  captureRecipeTypeUtilityOverrides,
  resolveRecipeTypeUtilities,
} from './recipeTypeUtilities'
import {
  deriveRecipeTypeUtilities,
  getRecipeTypeDefinition,
  recipeTypeRegistry,
} from '@/data/recipeTypes'
import { UnitSystem } from '@/common/units/UnitSystem'
import { validateModifierState } from './modifier.validation'
import type { ModifierPipelinePayload, PipelineResource } from './modifier.pipeline'
import type {
  RecipeModifierDefinition,
  PipelineContext,
  RuntimeUtilityResource,
} from './modifier.types'
import { GT_PARALLEL_LIMITS } from './modifiers/gregtech/gtParallel'

const recipe: RecipeNodeData = {
  recipe_id: 'r',
  machine_name: 'Machine',
  system: 'custom',
  recipe_type_id: 'custom_generic',
  recipe_type_parameters: {},
  duration_seconds: 4,
  inputs: [{ category: 'item', id: 'ore', amount: 2 }],
  outputs: [{ category: 'item', id: 'plate', amount: 1 }],
  metadata: {},
}
const gt: RecipeNodeData = {
  ...recipe,
  system: 'gregtech',
  recipe_type_id: 'gt_electric',
  recipe_type_parameters: { eu_per_tick: 32 },
  metadata: {},
  recipe_type_configuration: { energyHatches: [{ tier: 'HV', amps: 1 }] },
}

describe('resource conversion diagnostics', () => {
  it('retains the exact original arithmetic exception as its cause', () => {
    const units = new UnitSystem(DEFAULT_UNIT_SNAPSHOT)
    const original = units.toRate.bind(units)
    let originalFailure: unknown
    const conversion = vi.spyOn(UnitSystem.prototype, 'toRate').mockImplementation(function (
      ...args
    ) {
      try {
        return original(...args)
      } catch (error) {
        originalFailure = error
        throw error
      }
    })
    let failure: unknown
    try {
      runModifierPipeline({
        ...recipe,
        duration_seconds: 2,
        inputs: [{ category: 'item', id: 'ore', amount: Number.MIN_VALUE }],
      })
    } catch (error) {
      failure = error
    } finally {
      conversion.mockRestore()
    }
    expect(originalFailure).toBeInstanceOf(Error)
    expect((failure as Error).cause).toBe(originalFailure)
  })
  const groups = ['inputs', 'outputs', 'base_utility_inputs', 'base_utility_outputs'] as const
  const stages = [
    {
      stage: 'baseline rate',
      amount: Number.MIN_VALUE,
      duration: 2,
      prefixId: undefined,
      failure: 'Quantity division: underflow to zero',
      modified: false,
    },
    {
      stage: 'modified rate',
      amount: Number.MIN_VALUE,
      duration: 1,
      prefixId: undefined,
      failure: 'Quantity division: underflow to zero',
      modified: true,
    },
    {
      stage: 'quantity overflow',
      amount: 1e308,
      duration: 1e308,
      prefixId: 'k',
      failure: 'Resource ore quantity: overflow',
      modified: false,
    },
    {
      stage: 'quantity underflow',
      amount: Number.MIN_VALUE,
      duration: 0.001,
      prefixId: 'milli',
      failure: 'Resource ore quantity: underflow',
      modified: false,
    },
  ]
  it.each(groups.flatMap(group => stages.map(stage => ({ group, ...stage }))))(
    'locates $group $stage and preserves invalid preview',
    ({ group, amount, duration, prefixId, failure, modified }) => {
      const portId = `${group}-offending`
      const source: RecipeNodeData = {
        ...recipe,
        inputs: [],
        outputs: [],
        duration_seconds: duration,
        [group]: [
          { category: 'item', id: 'ore', amount: 0, portId: `${group}-other` },
          {
            category: 'item',
            id: 'ore',
            amount,
            portId,
            unit: [{ baseUnitId: 'item', prefixId, exponent: 1 }],
          },
        ],
        active_modifiers: modified
          ? [{ instance_id: 'slow', definition_id: 'time_multiplier', uiState: { multiplier: 2 } }]
          : [],
      }
      let failureError: unknown
      try {
        runModifierPipeline(source)
      } catch (error) {
        failureError = error
      }
      expect(failureError).toMatchObject({
        name: 'ResourceConversionError',
        portId,
        resourceId: 'item:ore',
      })
      expect((failureError as Error).cause).toBeInstanceOf(Error)
      expect((failureError as Error).message).toContain(failure)
      const preview = previewModifierPipeline(source, DEFAULT_UNIT_SNAPSHOT)
      expect(preview.final_ports).toEqual([])
      expect(preview.eligibility).toEqual({
        eligible: false,
        reasons: [(failureError as Error).message],
      })
    },
  )
})

describe('built-in modifier arithmetic contracts', () => {
  it.each([
    {
      definition_id: 'energy_multiplier',
      uiState: { multiplier: 2 },
      tier: 'LV',
      duration: 4,
      euRate: 1280,
    },
    { definition_id: 'gt_overclocker', uiState: {}, tier: 'HV', duration: 1, euRate: 10240 },
  ])(
    '$definition_id preserves custom utility input while changing GT power',
    ({ definition_id, uiState, tier, duration, euRate }) => {
      const result = runModifierPipeline({
        ...gt,
        recipe_type_configuration: { energyHatches: [{ tier, amps: 1 }] },
        base_utility_inputs: [
          {
            category: 'fluid',
            id: 'steam',
            amount: 7,
            time_base: 'rate_per_sec',
            portId: 'custom-steam-port',
            _uid: 'custom-steam',
            utility_type: 'fluid:steam',
            is_utility: true,
          },
        ],
        active_modifiers: [{ instance_id: 'step', definition_id, uiState }],
      })
      expect(result.utility_inputs.find(port => port.id === 'steam')).toMatchObject({
        category: 'fluid',
        id: 'steam',
        portId: 'custom-steam-port',
        _uid: 'custom-steam',
        utility_type: 'fluid:steam',
        amount: 7,
        quantity_amount: 7,
      })
      expect(result.utility_inputs.find(port => port.id === 'gt_eu')?.amount).toBe(euRate)
      expect(result.duration_seconds).toBe(duration)
    },
  )

  it('rejects chassis quantity underflow through the real pipeline while preserving true zero', () => {
    const source: RecipeNodeData = {
      ...recipe,
      inputs: [
        { category: 'item', id: 'ore', amount: Number.MIN_VALUE, time_base: 'rate_per_sec' },
      ],
      active_modifiers: [
        {
          instance_id: 'chassis',
          definition_id: 'base_chassis_efficiency',
          uiState: { efficiency: 0.01 },
        },
      ],
    }
    expect(() => runModifierPipeline(source)).toThrow('Chassis ore amount: underflow')
    expect(
      fixtureValue(
        runModifierPipeline({
          ...source,
          inputs: [{ ...fixtureValue(source.inputs[0]), amount: 0 }],
        }).recipe_inputs[0],
      ).amount,
    ).toBe(0)
  })

  it.each([[0.5], [3], [2, 3]])(
    'compounds chassis multipliers %j across quantities and duration',
    (...multipliers) => {
      const source: RecipeNodeData = {
        ...recipe,
        inputs: [{ category: 'item', id: 'ore', amount: 8, probability: 0.5 }],
        outputs: [{ category: 'item', id: 'plate', amount: 12 }],
        base_utility_inputs: [
          {
            category: 'energy',
            id: 'gt_eu',
            amount: 0.002,
            time_base: 'rate_per_tick',
            unit: [{ baseUnitId: 'EU', prefixId: 'k', exponent: 1 }],
          },
        ],
        base_utility_outputs: [
          { category: 'fluid', id: 'water', amount: 6, time_base: 'rate_per_sec' },
        ],
      }
      const baseline = runModifierPipeline(source)
      const result = runModifierPipeline({
        ...source,
        active_modifiers: multipliers.map((efficiency, index) => ({
          instance_id: `chassis-${index}`,
          definition_id: 'base_chassis_efficiency',
          uiState: { efficiency },
        })),
      })
      const factor = multipliers.reduce((product, value) => product * value, 1)
      expect(result.duration_seconds).toBe(4 * factor)
      expect(fixtureValue(result.recipe_inputs[0]).quantity_amount).toBe(8 * factor)
      expect(fixtureValue(result.recipe_inputs[0]).amount).toBe((8 * 0.5) / 4)
      expect(fixtureValue(result.recipe_outputs[0]).quantity_amount).toBe(12 * factor)
      expect(fixtureValue(result.recipe_outputs[0]).amount).toBe(12 / 4)
      expect(fixtureValue(result.utility_inputs[0]).quantity_amount).toBeCloseTo(2 * factor)
      expect(fixtureValue(result.utility_inputs[0]).amount).toBeCloseTo(2 * 20 * factor)
      expect(fixtureValue(result.utility_outputs[0]).amount).toBe(6 * factor)
      expect(fixtureValue(result.utility_outputs[0]).quantity_amount).toBe(6 * factor)
      expect(result.final_ports.map(({ port }) => port.portId)).toEqual(
        baseline.final_ports.map(({ port }) => port.portId),
      )
      expect(fixtureValue(result.recipe_inputs[0]).probability).toBe(0.5)
      expect(fixtureValue(result.utility_inputs[0]).unit).toEqual(
        fixtureValue(fixtureValue(source.base_utility_inputs)[0]).unit,
      )
      expect(fixtureValue(source.inputs[0]).amount).toBe(8)
    },
  )

  it.each([
    { tier: 'LV', tierDifference: 0 },
    { tier: 'MV', tierDifference: 1 },
    { tier: 'HV', tierDifference: 2 },
  ])(
    'boosts only configured probabilistic outputs at $tier and caps chance at one',
    ({ tier, tierDifference }) => {
      const source: RecipeNodeData = {
        ...gt,
        recipe_type_configuration: { energyHatches: [{ tier, amps: 1 }] },
        inputs: [{ category: 'item', id: 'dust', amount: 8, probability: 0.2 }],
        outputs: [
          { category: 'item', id: 'dust', amount: 8, probability: 0.2 },
          { category: 'item', id: 'capped', amount: 4, probability: 0.9 },
          { category: 'item', id: 'zero', amount: 4, probability: 0 },
          { category: 'item', id: 'certain', amount: 4, probability: 1 },
          { category: 'item', id: 'implicit', amount: 4 },
          { category: 'item', id: 'unconfigured', amount: 4, probability: 0.3 },
          { category: 'fluid', id: 'dust', amount: 4, probability: 0.4 },
        ],
        base_utility_outputs: [
          {
            category: 'fluid',
            id: 'steam',
            amount: 12,
            probability: 0.1,
            time_base: 'rate_per_sec',
          },
        ],
      }
      const baseline = runModifierPipeline(source)
      const result = runModifierPipeline({
        ...source,
        active_modifiers: [
          {
            instance_id: 'boost',
            definition_id: 'gt_probability_output',
            uiState: {
              'boost:item:dust': 0.15,
              'boost:item:capped': 0.2,
              'boost:item:zero': 0.5,
              'boost:item:certain': 0.5,
              'boost:item:implicit': 0.5,
              'boost:fluid:steam': 0.2,
            },
          },
        ],
      })
      const dustChance = 0.2 + 0.15 * tierDifference
      expect(fixtureValue(result.recipe_outputs[0]).probability).toBeCloseTo(dustChance)
      expect(fixtureValue(result.recipe_outputs[0]).amount).toBeCloseTo(
        (8 * dustChance) / result.duration_seconds,
      )
      expect(fixtureValue(result.recipe_outputs[1]).probability).toBe(
        tierDifference === 0 ? 0.9 : 1,
      )
      expect(fixtureValue(result.recipe_outputs[1]).amount).toBeCloseTo(
        (4 * (tierDifference === 0 ? 0.9 : 1)) / result.duration_seconds,
      )
      expect(result.recipe_outputs.slice(2)).toEqual(baseline.recipe_outputs.slice(2))
      expect(fixtureValue(result.utility_outputs[0]).probability).toBeCloseTo(
        0.1 + 0.2 * tierDifference,
      )
      expect(fixtureValue(result.utility_outputs[0]).amount).toBeCloseTo(
        12 * (0.1 + 0.2 * tierDifference),
      )
      expect(result.recipe_inputs).toEqual(baseline.recipe_inputs)
      expect(result.utility_inputs).toEqual(baseline.utility_inputs)
      expect(result.duration_seconds).toBe(baseline.duration_seconds)
      expect(result.recipe_outputs.map(port => port.quantity_amount)).toEqual(
        baseline.recipe_outputs.map(port => port.quantity_amount),
      )
    },
  )

  it.each([
    { amount: 32, time_base: 'rate_per_tick' as const },
    { amount: 1280, time_base: 'rate_per_sec' as const },
    { amount: 5120, time_base: 'per_cycle' as const },
    {
      amount: 0.032,
      time_base: 'rate_per_tick' as const,
      unit: [{ baseUnitId: 'EU', prefixId: 'k', exponent: 1 }],
    },
  ])(
    'uses baseline voltage for probability after overclocking with equivalent $time_base energy',
    declaration => {
      const result = runModifierPipeline(
        {
          ...gt,
          recipe_type_utility_overrides: { 'utility-gt_energy': declaration },
          outputs: [{ category: 'item', id: 'plate', amount: 8, probability: 0.2 }],
          active_modifiers: [
            { instance_id: 'oc', definition_id: 'gt_overclocker', uiState: {} },
            {
              instance_id: 'boost',
              definition_id: 'gt_probability_output',
              uiState: { 'boost:item:plate': 0.15 },
            },
          ],
        },
        { ...DEFAULT_UNIT_SNAPSHOT, ticksPerSecond: 40 },
      )
      // LV recipe to HV hardware spans two tiers even after the earlier overclock step.
      expect(fixtureValue(result.recipe_outputs[0]).probability).toBe(0.5)
      expect(result.duration_seconds).toBe(1)
      expect(fixtureValue(result.recipe_outputs[0]).amount).toBe((8 * 0.5) / 1)
      expect(fixtureValue(result.utility_inputs[0]).amount).toBe(32 * 4 ** 2 * 40)
    },
  )
})

describe('declared modifier state boundaries', () => {
  it.each([
    { input: gt, definition_id: 'gt_overclocker', defaults: { perfectOverclock: false } },
    { input: gt, definition_id: 'gt_parallel', defaults: { parallelLimit: '4' } },
    { input: recipe, definition_id: 'time_multiplier', defaults: { multiplier: 1 } },
    {
      input: recipe,
      definition_id: 'chance_output',
      defaults: { targetResourceId: '', probability: 1 },
    },
  ])(
    '$definition_id accepts omitted controls with the same result as declared defaults',
    ({ input, definition_id, defaults }) => {
      /**
       * Evaluate the selected modifier with one candidate set of UI settings.
       * @param uiState - Candidate settings to pass to the modifier.
       * @returns The pipeline result for the supplied settings.
       */
      const run = (uiState: Record<string, unknown>) =>
        runModifierPipeline({
          ...input,
          active_modifiers: [{ instance_id: 'settings', definition_id, uiState }],
        })
      const omitted = run({})
      const explicit = run(defaults)
      expect(omitted.final_ports).toEqual(explicit.final_ports)
      expect(omitted.trace).toEqual(explicit.trace)
      expect(omitted.duration_seconds).toBe(explicit.duration_seconds)
      expect(omitted.actual_parallel).toBe(explicit.actual_parallel)
    },
  )

  it.each([undefined, null, 0, 1, '', 'false', [], {}])(
    'rejects own nonboolean toggle %j instead of using its default',
    perfectOverclock => {
      expect(() =>
        runModifierPipeline({
          ...gt,
          active_modifiers: [
            {
              instance_id: 'toggle',
              definition_id: 'gt_overclocker',
              uiState: { perfectOverclock },
            },
          ],
        }),
      ).toThrow('Invalid gt_overclocker.perfectOverclock: expected boolean')
    },
  )

  it.each([undefined, null, false, [], {}, '', ' 4 ', 3, '3', NaN, Infinity])(
    'rejects unsupported parallel selection %j',
    parallelLimit => {
      expect(() =>
        runModifierPipeline({
          ...gt,
          active_modifiers: [
            { instance_id: 'select', definition_id: 'gt_parallel', uiState: { parallelLimit } },
          ],
        }),
      ).toThrow('Invalid gt_parallel.parallelLimit: unsupported option')
    },
  )

  it.each(GT_PARALLEL_LIMITS)(
    'accepts numeric and string parallel selection %s with identical scaling',
    parallelLimit => {
      /**
       * Evaluate a GregTech parallel selection with zero configured EU draw.
       * @param value - Candidate parallel-limit field value.
       * @returns The pipeline result for the supplied limit.
       */
      const run = (value: string | number) =>
        runModifierPipeline({
          ...gt,
          recipe_type_parameters: { eu_per_tick: 0 },
          active_modifiers: [
            {
              instance_id: 'select',
              definition_id: 'gt_parallel',
              uiState: { parallelLimit: value },
            },
          ],
        })
      const numeric = run(parallelLimit)
      const text = run(String(parallelLimit))
      expect(numeric.actual_parallel).toBe(parallelLimit)
      expect(numeric.final_ports).toEqual(text.final_ports)
      expect(fixtureValue(numeric.recipe_outputs[0]).amount).toBe(
        parallelLimit / recipe.duration_seconds,
      )
    },
  )

  it.each(['', 'plate', 'missing', '7', 7])(
    'accepts unrestricted built-in output selection %j and changes only matching outputs',
    targetResourceId => {
      const result = runModifierPipeline({
        ...recipe,
        outputs: [
          { category: 'item', id: 'plate', amount: 8 },
          { category: 'item', id: '7', amount: 4 },
        ],
        active_modifiers: [
          {
            instance_id: 'select',
            definition_id: 'chance_output',
            uiState: { targetResourceId, probability: 0.5 },
          },
        ],
      })
      expect(result.recipe_outputs.map(port => port.amount)).toEqual([
        targetResourceId === '' || targetResourceId === 'plate' ? 1 : 2,
        targetResourceId === '' || String(targetResourceId) === '7' ? 0.5 : 1,
      ])
    },
  )

  it.each([undefined, null, false, [], {}])(
    'rejects non-scalar output selection %j even with empty options',
    targetResourceId => {
      expect(() =>
        runModifierPipeline({
          ...recipe,
          active_modifiers: [
            {
              instance_id: 'select',
              definition_id: 'chance_output',
              uiState: { targetResourceId },
            },
          ],
        }),
      ).toThrow('Invalid chance_output.targetResourceId: unsupported option')
    },
  )

  it.each([0.01, 1000, '0.01', '1000', ' 2.5 ', '1e1'])(
    'accepts time multiplier range endpoints and finite numeric strings %j',
    multiplier => {
      const result = runModifierPipeline({
        ...recipe,
        active_modifiers: [
          { instance_id: 'number', definition_id: 'time_multiplier', uiState: { multiplier } },
        ],
      })
      expect(result.duration_seconds).toBe(recipe.duration_seconds * Number(multiplier))
      expect(fixtureValue(result.recipe_outputs[0]).amount).toBe(1 / result.duration_seconds)
    },
  )

  it.each([
    undefined,
    null,
    false,
    true,
    [],
    {},
    '',
    '   ',
    'bad',
    'NaN',
    'Infinity',
    NaN,
    Infinity,
    -Infinity,
    0.009,
    1000.001,
    '0.009',
    '1000.001',
  ])('rejects invalid numeric state %j before evaluator fallback or coercion', multiplier => {
    const input: RecipeNodeData = {
      ...recipe,
      active_modifiers: [
        { instance_id: 'number', definition_id: 'time_multiplier', uiState: { multiplier } },
      ],
    }
    const reason =
      'Invalid time_multiplier.multiplier: expected a finite number in its declared range'
    expect(() => runModifierPipeline(input)).toThrow(reason)
    expect(previewModifierPipeline(input, DEFAULT_UNIT_SNAPSHOT)).toMatchObject({
      final_ports: [],
      eligibility: { eligible: false, reasons: [reason] },
    })
  })

  it.each([0, 1, '0', '1'])('accepts probability endpoints %j including true zero', probability => {
    const result = runModifierPipeline({
      ...recipe,
      active_modifiers: [
        { instance_id: 'number', definition_id: 'chance_output', uiState: { probability } },
      ],
    })
    expect(fixtureValue(result.recipe_outputs[0]).amount).toBe(
      Number(probability) / recipe.duration_seconds,
    )
  })

  it.each([-0.001, 1.001, '-0.001', '1.001'])(
    'rejects probability %j outside declared bounds before evaluator clamping',
    probability => {
      expect(() =>
        runModifierPipeline({
          ...recipe,
          active_modifiers: [
            { instance_id: 'number', definition_id: 'chance_output', uiState: { probability } },
          ],
        }),
      ).toThrow('Invalid chance_output.probability: expected a finite number in its declared range')
    },
  )

  // No built-in omits options/bounds or declares slider. Exercise the validator's
  // existing declaration type directly without registering a fictitious plugin.
  /**
   * Create a registry declaration using the time multiplier and a candidate control schema.
   * @param control - Control declaration under test.
   * @returns A modifier definition with the supplied control.
   */
  const declaration = (
    control: RecipeModifierDefinition['ui_schema'][number],
  ): RecipeModifierDefinition => ({
    ...fixtureValue(modifierRegistry.time_multiplier),
    ui_schema: [control],
  })
  it('accepts a select declaration without options, including its default', () => {
    const definition = declaration({
      key: 'choice',
      label: 'Choice',
      type: 'select',
      defaultValue: 'default',
    })
    for (const state of [{}, { choice: 'other' }, { choice: 7 }]) {
      expect(() => validateModifierState(definition, state)).not.toThrow()
    }
    expect(() => validateModifierState(definition, { choice: false })).toThrow('unsupported option')
  })
  it.each(['number', 'slider'] as const)(
    'validates %s with optional, one-sided and inclusive bounds',
    type => {
      const control = { key: 'value', label: 'Value', type, defaultValue: 0 }
      const unbounded = declaration(control)
      for (const value of [-1e6, 0, 1e6, ' -2.5 '])
        expect(() => validateModifierState(unbounded, { value })).not.toThrow()
      expect(() => validateModifierState(unbounded, {})).not.toThrow()
      const lower = declaration({ ...control, min: 0 })
      expect(() => validateModifierState(lower, { value: '0' })).not.toThrow()
      expect(() => validateModifierState(lower, { value: 1e6 })).not.toThrow()
      expect(() => validateModifierState(lower, { value: -0.001 })).toThrow('declared range')
      const upper = declaration({ ...control, max: 1 })
      expect(() => validateModifierState(upper, { value: '1' })).not.toThrow()
      expect(() => validateModifierState(upper, { value: -1e6 })).not.toThrow()
      expect(() => validateModifierState(upper, { value: 1.001 })).toThrow('declared range')
    },
  )
})

describe('final GT operating eligibility', () => {
  const oc = { instance_id: 'oc', definition_id: 'gt_overclocker', uiState: {} }
  const parallel = { instance_id: 'p', definition_id: 'gt_parallel', uiState: { parallelLimit: 4 } }
  /**
   * Create an energy multiplier instance for the sequence under test.
   * @param multiplier - Factor stored in the instance settings.
   * @param instance_id - Unique instance ID in the sequence.
   * @returns A configured energy multiplier instance.
   */
  const energy = (multiplier: number, instance_id = 'e') => ({
    instance_id,
    definition_id: 'energy_multiplier',
    uiState: { multiplier },
  })

  it.each([
    { energyHatches: null },
    { energyHatches: [{ tier: 'unknown', amps: 1 }] },
    { energyHatches: [{ tier: 'LV', amps: 0 }] },
    { energyHatches: [{ tier: 'LV', amps: -1 }] },
  ])(
    'rejects malformed persisted hardware instead of relying on helper fallbacks: %j',
    ({ energyHatches }) => {
      expect(() =>
        runModifierPipeline({ ...gt, recipe_type_configuration: { energyHatches } }),
      ).toThrow()
    },
  )

  it.each([
    { input: recipe, definition: 'base_chassis_efficiency', state: { efficiency: Infinity } },
    { input: recipe, definition: 'time_multiplier', state: { multiplier: 0 } },
    { input: recipe, definition: 'chance_output', state: { probability: 1.1 } },
    { input: gt, definition: 'energy_multiplier', state: { multiplier: -1 } },
    { input: gt, definition: 'gt_parallel', state: { parallelLimit: '3' } },
    { input: gt, definition: 'gt_overclocker', state: { perfectOverclock: 'true' } },
  ])(
    'rejects invalid $definition settings before they affect later modifiers',
    ({ input, definition, state }) => {
      expect(() =>
        runModifierPipeline({
          ...input,
          active_modifiers: [{ instance_id: 'invalid', definition_id: definition, uiState: state }],
        }),
      ).toThrow(`Invalid ${definition}`)
    },
  )

  it('rejects a negative energy multiplier before a later overwrite can mask it', () => {
    const steps = [energy(-1, 'negative'), oc, energy(-1, 'still-negative')]
    expect(() => runModifierPipeline({ ...gt, active_modifiers: steps })).toThrow(
      'Invalid energy_multiplier.multiplier',
    )
  })

  it.each(GT_PARALLEL_LIMITS)(
    'accepts the complete GT parallel picker contract: %s',
    parallelLimit => {
      const result = runModifierPipeline({
        ...gt,
        recipe_type_parameters: { eu_per_tick: 0 },
        active_modifiers: [
          {
            instance_id: 'parallel',
            definition_id: 'gt_parallel',
            uiState: { parallelLimit: String(parallelLimit) },
          },
        ],
      })
      expect(result.actual_parallel).toBe(parallelLimit)
    },
  )

  it('rejects a nonfinite probability boost instead of silently ignoring it', () => {
    const input: RecipeNodeData = {
      ...gt,
      outputs: gt.outputs.map(output => ({ ...output, probability: 0.5 })),
      active_modifiers: [
        {
          instance_id: 'boost',
          definition_id: 'gt_probability_output',
          uiState: { 'boost:item:plate': Number.NaN },
        },
      ],
    }
    expect(() => runModifierPipeline(input)).toThrow(
      'Invalid gt_probability_output.boost:item:plate',
    )
  })

  it('skips parallel scaling and rejects operation when the hatch pool is empty', () => {
    const result = runModifierPipeline({
      ...gt,
      recipe_type_configuration: { energyHatches: [] },
      active_modifiers: [parallel],
    })
    expect(result.eligibility.eligible).toBe(false)
    expect(result.actual_parallel).toBe(1)
    expect(result.duration_seconds).toBe(4)
    expect(result.recipe_inputs[0]?.amount).toBe(0.5)
    expect(result.recipe_outputs[0]?.amount).toBe(0.25)
    expect(result.utility_inputs[0]?.amount).toBe(640)
    expect(result.trace.find(step => step.instanceId === 'p')?.reason).toContain('供电不足')
  })

  it.each([
    { amount: 32, time_base: 'rate_per_tick' as const },
    { amount: 640, time_base: 'rate_per_sec' as const },
    { amount: 2560, time_base: 'per_cycle' as const },
    {
      amount: 0.032,
      time_base: 'rate_per_tick' as const,
      unit: [{ baseUnitId: 'EU', prefixId: 'k', exponent: 1 }],
    },
  ])('checks equivalent physical power for $time_base', override => {
    const result = runModifierPipeline({
      ...gt,
      recipe_type_configuration: { energyHatches: [{ tier: 'LV', amps: 1 }] },
      recipe_type_utility_overrides: { 'utility-gt_energy': override },
      active_modifiers: [oc, energy(2)],
    })
    expect(result.eligibility.eligible).toBe(false)
    expect(result.utility_inputs[0]?.amount).toBe(1280)
  })

  it.each([
    {
      name: 'late increase',
      base: 32,
      tier: 'LV',
      amps: 1,
      steps: [oc, energy(2)],
      rate: 1280,
      eligible: false,
      count: 1,
    },
    {
      name: 'recovery after skipped OC',
      base: 32,
      tier: 'LV',
      amps: 1,
      steps: [energy(2), oc, energy(0.5, 'save')],
      rate: 640,
      eligible: true,
      count: 1,
    },
    {
      name: 'parallel late increase',
      base: 32,
      tier: 'MV',
      amps: 1,
      steps: [parallel, oc, energy(2)],
      rate: 5120,
      eligible: false,
      count: 4,
    },
    {
      name: 'parallel savings do not rerun OC',
      base: 32,
      tier: 'MV',
      amps: 1,
      steps: [parallel, oc, energy(0.5)],
      rate: 1280,
      eligible: true,
      count: 4,
    },
    {
      name: 'baseline voltage despite savings',
      base: 128,
      tier: 'LV',
      amps: 8,
      steps: [oc, energy(0.125)],
      rate: 320,
      eligible: false,
      count: 1,
    },
    {
      name: 'native zero uses explicit parallel limit',
      base: 0,
      tier: 'LV',
      amps: 1,
      steps: [parallel, oc],
      rate: 0,
      eligible: true,
      count: 4,
    },
  ])('$name', ({ base, tier, amps, steps, rate, eligible, count }) => {
    const result = runModifierPipeline({
      ...gt,
      recipe_type_parameters: { eu_per_tick: base },
      recipe_type_configuration: { energyHatches: [{ tier, amps }] },
      active_modifiers: steps,
    })
    expect(result.eligibility.eligible).toBe(eligible)
    expect(result.utility_inputs[0]?.amount).toBe(rate)
    expect(result.actual_parallel).toBe(count)
    expect(result.duration_seconds).toBe(4)
    expect(result.recipe_outputs[0]?.amount).toBe(count / 4)
    if (eligible) expect(result.eligibility.reasons).toEqual([])
    if (steps[0]?.instance_id === 'e')
      expect(result.trace.find(step => step.instanceId === 'oc')?.reason).toContain('供电不足')
  })
})

describe('recipeType parameter and utility ownership', () => {
  it.each(['energy', undefined])(
    'preserves generated identity with compatible extra category metadata %s',
    category => {
      const override: Partial<Resource> = { category, amount: 32 }
      const source: RecipeNodeData = {
        ...gt,
        recipe_type_utility_overrides: { 'utility-gt_energy': override },
      }
      const result = runModifierPipeline(source)
      expect(fixtureValue(result.utility_inputs[0])).toMatchObject({
        category: 'energy',
        id: 'gt_eu',
        _uid: 'utility-gt_energy',
      })
    },
  )

  it('rejects a colon in the original utility override category before shaping', () => {
    const override: Partial<Resource> = { category: 'energy:custom', amount: 32 }
    const source: RecipeNodeData = {
      ...gt,
      recipe_type_utility_overrides: { 'utility-gt_energy': override },
    }
    expect(() => runModifierPipeline(source)).toThrow(
      'Invalid category identity at recipe.recipe_type_utility_overrides["utility-gt_energy"].category',
    )
  })
  it.each<Partial<Resource>>([
    { id: 'other' },
    { category: 'item' },
    { routing_mode: 'wired' },
    { is_utility: false },
    { utility_type: 'fluid:water' },
    { scaling: 'per_installed_machine' },
    { probability: 0.5 },
    { consumable: false },
    { routing_locked: false },
  ])('rejects structural overrides of a fixed port: %j', patch => {
    const shaped = ensureRecipeDataShape(gt)
    expect(() =>
      ensureRecipeDataShape({
        ...shaped,
        recipe_type_utility_overrides: { 'utility-gt_energy': patch },
      }),
    ).toThrow('Fixed recipe type port field')
    expect(() =>
      captureRecipeTypeUtilityOverrides({
        ...shaped,
        base_utility_inputs: [{ ...fixtureValue(shaped.base_utility_inputs[0]), ...patch }],
      }),
    ).toThrow('Fixed recipe type port field')
  })

  it('rejects duplicated or reversed type-owned ports and injected port identities', () => {
    const shaped = ensureRecipeDataShape(gt)
    const port = fixtureValue(shaped.base_utility_inputs[0])
    expect(() =>
      ensureRecipeDataShape({
        ...shaped,
        base_utility_inputs: [port, { ...port, portId: 'duplicate' }],
      }),
    ).toThrow('Duplicate or misplaced')
    expect(() => ensureRecipeDataShape({ ...shaped, base_utility_outputs: [port] })).toThrow(
      'Duplicate or misplaced',
    )
    expect(() =>
      runModifierPipeline({ ...shaped, base_utility_inputs: [], base_outputs: [port] }),
    ).toThrow('Misplaced')
    expect(() =>
      runModifierPipeline({ ...shaped, base_inputs: [{ ...port, is_utility: false }] }),
    ).toThrow('Misplaced')
    expect(() =>
      runModifierPipeline({ ...shaped, base_outputs: [...shaped.base_outputs, port] }),
    ).toThrow('Misplaced')
    expect(() =>
      runModifierPipeline({ ...shaped, base_utility_outputs: [{ ...port, _uid: undefined }] }),
    ).toThrow('Duplicate or misplaced')
    expect(() =>
      ensureRecipeDataShape(
        Object.assign({}, shaped, {
          recipe_type_utility_overrides: { 'utility-gt_energy': { portId: 'injected' } },
        }),
      ),
    ).toThrow('Fixed recipe type port field')
  })

  it('reports misplaced material ports identified only by their utility type', () => {
    const port: Resource = {
      category: 'energy',
      id: 'gt_eu',
      amount: 32,
      utility_type: 'energy:gt_eu',
    }
    for (const field of ['inputs', 'outputs'] as const) {
      expect(() =>
        runModifierPipeline({ ...gt, [field]: [port], recipe_type_utility_overrides: {} }),
      ).toThrow('Misplaced recipe type port: energy:gt_eu')
    }
  })

  it('resolves a generic recipe with explicit empty overrides and omitted parameters', () => {
    const draft = { ...recipe, recipe_type_utility_overrides: {} }
    delete draft.recipe_type_parameters
    expect(resolveRecipeTypeUtilities(draft)).toEqual({
      materials: draft.inputs,
      utilityInputs: [],
      utilityOutputs: [],
      overrides: {},
    })
  })

  it('projects a fixed utility output with the edits allowed by its own definition', () => {
    const typeId = 'test_fixed_utility_output'
    const portUid = 'utility-exhaust'
    recipeTypeRegistry[typeId] = {
      ...getRecipeTypeDefinition('custom_generic'),
      id: typeId,
      fixed_utilities: {
        exhaust: {
          io: 'output',
          type: 'fluid:exhaust',
          routing_mode: 'wired',
          editable_fields: ['amount'],
        },
      },
    }
    try {
      const generated = deriveRecipeTypeUtilities(typeId, {})
      expect(generated.utilityInputs).toEqual([])
      expect(generated.utilityOutputs).toMatchObject([
        { _uid: portUid, category: 'fluid', id: 'exhaust', amount: 0, is_utility: true },
      ])
      expect(generated.utilityOutputs[0]).not.toHaveProperty('definition')

      const result = runModifierPipeline({
        ...recipe,
        recipe_type_id: typeId,
        recipe_type_utility_overrides: { [portUid]: { amount: 8 } },
      })
      expect(result.utility_inputs).toEqual([])
      expect(result.utility_outputs).toMatchObject([{ _uid: portUid, amount: 2 }])
      expect(result.final_ports.find(({ port }) => port._uid === portUid)?.direction).toBe('output')
      expect(() =>
        runModifierPipeline({
          ...recipe,
          recipe_type_id: typeId,
          recipe_type_utility_overrides: { [portUid]: { routing_mode: 'global' } },
        }),
      ).toThrow(`Fixed recipe type port field: ${portUid}.routing_mode`)
    } finally {
      Reflect.deleteProperty(recipeTypeRegistry, typeId)
    }
  })

  it.each([
    { energyHatches: null },
    { energyHatches: [{ tier: 'unknown', amps: 1 }] },
    { energyHatches: [{ tier: 'LV', amps: -1 }] },
    { energyHatches: [{ tier: 'LV', amps: 1.5 }] },
    { unexpected: true },
  ])('validates configuration through its owning type: %j', recipe_type_configuration => {
    expect(() => ensureRecipeDataShape({ ...gt, recipe_type_configuration })).toThrow()
  })

  it('keeps explicit material energy independent from type eligibility and fixed utility structure', () => {
    const generic = runModifierPipeline({
      ...recipe,
      inputs: [{ category: 'energy', id: 'gt_eu', amount: 32, time_base: 'rate_per_tick' }],
    })
    expect(fixtureValue(generic.recipe_inputs[0]).amount).toBe(640)
    expect(generic.utility_inputs).toEqual([])
    expect(generic.trace).toEqual([])
    expect(generic.eligibility).toEqual({ eligible: true, reasons: [] })
    expect(() =>
      runModifierPipeline({
        ...recipe,
        active_modifiers: [{ instance_id: 'oc', definition_id: 'gt_overclocker', uiState: {} }],
      }),
    ).toThrow('Incompatible')
  })

  it('rejects undeclared parameters instead of migrating development-era fields', () => {
    expect(() =>
      ensureRecipeDataShape({
        ...gt,
        recipe_type_parameters: { eu_per_tick: 32, can_overclock: false, base_voltage: 'EV' },
      }),
    ).toThrow()
    expect(() => ensureRecipeDataShape({ ...gt, recipe_type_id: undefined })).toThrow(
      'Unknown recipe type',
    )
  })

  it('keeps a stable preview identity for a missing-type draft while rejecting computation', () => {
    const draft: RecipeNodeData = structuredClone(recipe)
    delete draft.recipe_type_id

    expect(() => runModifierPipeline(draft)).toThrow('Unknown recipe type: (missing)')
    const preview = previewModifierPipeline(draft, DEFAULT_UNIT_SNAPSHOT)
    expect(preview).toMatchObject({
      recipe_inputs: [],
      recipe_outputs: [],
      utility_inputs: [],
      utility_outputs: [],
      final_ports: [],
      eligibility: { eligible: false, reasons: ['Unknown recipe type: (missing)'] },
    })
    expect(preview.cache_key).not.toBe('')
    expect(previewModifierPipeline(structuredClone(draft), DEFAULT_UNIT_SNAPSHOT).cache_key).toBe(
      preview.cache_key,
    )

    const resolved = previewModifierPipeline(
      { ...draft, recipe_type_id: 'custom_generic' },
      DEFAULT_UNIT_SNAPSHOT,
    )
    expect(resolved.eligibility).toEqual({ eligible: true, reasons: [] })
    expect(resolved.final_ports).not.toEqual([])
    expect(resolved.cache_key).not.toBe(preview.cache_key)
  })

  it('includes type definition versions in computation identity', () => {
    const shaped = ensureRecipeDataShape(recipe)
    const before = computationKey(shaped, DEFAULT_UNIT_SNAPSHOT)
    const definition = fixtureValue(recipeTypeRegistry.custom_generic)
    const original = definition.version
    try {
      definition.version++
      expect(computationKey(shaped, DEFAULT_UNIT_SNAPSHOT)).not.toBe(before)
    } finally {
      definition.version = original
    }
  })
  it('keeps metadata separate from declared type parameters', () => {
    const input: RecipeNodeData = { ...gt, metadata: { eu_per_tick: 999, note: 'keep' } }
    const shaped = ensureRecipeDataShape(input)
    expect(shaped.recipe_type_parameters).toEqual({ eu_per_tick: 32 })
    expect(shaped.metadata).toEqual({ eu_per_tick: 999, note: 'keep' })
    expect(shaped).not.toHaveProperty('recipe_type_version')
    expect(ensureRecipeDataShape(shaped)).toEqual(shaped)
    expect(input.metadata.eu_per_tick).toBe(999)
    expect(runModifierPipeline(shaped).utility_inputs).toEqual(
      runModifierPipeline(input).utility_inputs,
    )
  })

  it('rebuilds generated amounts from changed parameters while preserving explicit edits and port identities', () => {
    const shaped = ensureRecipeDataShape(gt)
    const changed = ensureRecipeDataShape({
      ...shaped,
      recipe_type_parameters: { eu_per_tick: 64 },
    })
    expect(fixtureValue(changed.base_utility_inputs[0]).amount).toBe(64)
    const originalPortId = fixtureValue(shaped.base_utility_inputs[0]).portId
    const changedPortId = fixtureValue(changed.base_utility_inputs[0]).portId
    expect(originalPortId).toBe('utility-gt_energy')
    expect(changedPortId).toMatch(/\S/)
    expect(changedPortId).toBe(originalPortId)
    const edited = captureRecipeTypeUtilityOverrides({
      ...shaped,
      base_utility_inputs: [{ ...fixtureValue(shaped.base_utility_inputs[0]), amount: 48 }],
    })
    const restored = ensureRecipeDataShape({
      ...edited,
      recipe_type_parameters: { eu_per_tick: 64 },
    })
    expect(fixtureValue(restored.base_utility_inputs[0]).amount).toBe(48)
    expect(restored.recipe_type_utility_overrides?.['utility-gt_energy']).toEqual({ amount: 48 })
  })

  it('rejects unknown identities, versions and invalid extension fields', () => {
    expect(() => ensureRecipeDataShape({ ...gt, recipe_type_id: 'missing' })).toThrow(
      'Unknown recipe type',
    )
    expect(() =>
      ensureRecipeDataShape({ ...gt, recipe_type_parameters: { eu_per_tick: -1 } }),
    ).toThrow()
    expect(() =>
      ensureRecipeDataShape({ ...gt, recipe_type_parameters: { misspelled: 32 } }),
    ).toThrow()
  })

  it('switches through one transition while preserving materials and user-added utilities', () => {
    const source = ensureRecipeDataShape({
      ...gt,
      base_utility_inputs: [
        {
          category: 'fluid',
          id: 'steam',
          amount: 2,
          portId: 'steam',
          _uid: 'custom-steam',
          is_utility: true,
        },
      ],
    })
    const changed = changeRecipeType(source, 'fluid_networked')
    expect(changed.recipe_type_parameters).toEqual({})
    expect(changed.recipe_type_utility_overrides).toEqual({})
    expect(changed.base_inputs).toEqual(source.base_inputs)
    expect(changed.base_utility_inputs.map(port => port.id)).toEqual(['water', 'steam'])
    expect(changed.active_modifiers).toEqual([])
    expect(changeRecipeType(source, 'gt_electric')).toEqual(source)
  })
})
describe('deterministic Context → Effect compilation', () => {
  it.each([0, 1, 8])(
    'converts ports only at input and final output boundaries with %s time modifiers',
    count => {
      const conversion = vi.spyOn(UnitSystem.prototype, 'toRate')
      try {
        const result = runModifierPipeline({
          ...recipe,
          active_modifiers: Array.from({ length: count }, (_, index) => ({
            instance_id: `time-${index}`,
            definition_id: 'time_multiplier',
            uiState: { multiplier: 2 },
          })),
        })
        expect(conversion).toHaveBeenCalledTimes(2 * (recipe.inputs.length + recipe.outputs.length))
        expect(result.duration_seconds).toBe(4 * 2 ** count)
        expect(fixtureValue(result.recipe_inputs[0]).amount).toBe(2 / (4 * 2 ** count))
        expect(result.trace).toHaveLength(count)
      } finally {
        conversion.mockRestore()
      }
    },
  )

  it.each([
    { amount: -1 },
    { amount: Infinity },
    { probability: -0.5 },
    { probability: 2 },
    { unit: [{ baseUnitId: 'missing', exponent: 1 }] },
  ])('rejects invalid input before a zero-chance modifier can mask it: %j', patch => {
    expect(() =>
      runModifierPipeline({
        ...recipe,
        outputs: [{ category: 'item', id: 'plate', amount: 1, ...patch }],
        active_modifiers: [
          { instance_id: 'chance', definition_id: 'chance_output', uiState: { probability: 0 } },
        ],
      }),
    ).toThrow()
  })

  it('rejects duplicate persisted port identities across input and output', () => {
    expect(() =>
      runModifierPipeline({
        ...recipe,
        inputs: [{ ...fixtureValue(recipe.inputs[0]), portId: 'shared' }],
        outputs: [{ ...fixtureValue(recipe.outputs[0]), portId: 'shared' }],
      }),
    ).toThrow('Duplicate portId: shared')
  })

  it('rejects final rates that become unrepresentable after a real time modifier', () => {
    const source: RecipeNodeData = {
      ...recipe,
      outputs: [{ category: 'item', id: 'plate', amount: 1e308, portId: 'plate' }],
      active_modifiers: [
        { instance_id: 'fast', definition_id: 'time_multiplier', uiState: { multiplier: 0.01 } },
      ],
    }
    expect(() => runModifierPipeline(source)).toThrow('Quantity division: overflow')
    expect(previewModifierPipeline(source, DEFAULT_UNIT_SNAPSHOT)).toMatchObject({
      final_ports: [],
      eligibility: { eligible: false, reasons: [expect.stringContaining('at port "plate"')] },
    })
  })

  it('normalizes the final rate rather than a temporary duration that later modifiers replace', () => {
    const result = runModifierPipeline({
      ...recipe,
      duration_seconds: 1,
      outputs: [{ category: 'item', id: 'tiny', amount: Number.MIN_VALUE }],
      active_modifiers: [
        { instance_id: 'slow', definition_id: 'time_multiplier', uiState: { multiplier: 2 } },
        { instance_id: 'restore', definition_id: 'time_multiplier', uiState: { multiplier: 0.5 } },
      ],
    })
    expect(result.duration_seconds).toBe(1)
    expect(fixtureValue(result.recipe_outputs[0]).amount).toBe(Number.MIN_VALUE)
    expect(result.trace.map(step => step.durationAfter)).toEqual([2, 1])
  })

  it('returns identical snapshots including identities and trace', () => {
    expect(runModifierPipeline(gt)).toEqual(runModifierPipeline(gt))
    expect(fixtureValue(gt.inputs[0]).portId).toBeUndefined()
  })
  it('parallel configuration affects subsequent overclocking and rejects the reverse order', () => {
    const instances = [
      { instance_id: 'p', definition_id: 'gt_parallel', uiState: { parallelLimit: 4 } },
      { instance_id: 'oc', definition_id: 'gt_overclocker', uiState: {} },
    ]
    const parallel = runModifierPipeline({ ...gt, active_modifiers: instances })
    const single = runModifierPipeline(gt)
    expect(parallel.actual_parallel).toBe(4)
    expect(parallel.duration_seconds).toBe(2)
    expect(single.duration_seconds).toBe(1)
    expect(() =>
      runModifierPipeline({ ...gt, active_modifiers: [...instances].reverse() }),
    ).toThrow('must run after')
  })
  it('exposes stopped eligibility without erasing material output evidence', () => {
    const stopped = runModifierPipeline({
      ...gt,
      recipe_type_configuration: { energyHatches: [{ tier: 'ULV', amps: 1 }] },
    })
    expect(stopped.eligibility.eligible).toBe(false)
    expect(stopped.eligibility.reasons[0]).toContain('供电不足')
    expect(fixtureValue(stopped.recipe_outputs[0]).amount).toBeGreaterThan(0)
  })
  it('accepts legitimate energy-consuming facilities without ordinary material outputs', () => {
    const result = runModifierPipeline({ ...gt, outputs: [] })
    expect(result.eligibility.eligible).toBe(true)
    expect(fixtureValue(result.utility_inputs[0]).amount).toBeGreaterThan(0)
  })
  it('preserves custom resource categories and applies probability once', () => {
    const result = runModifierPipeline({
      ...recipe,
      outputs: [
        {
          category: 'custom',
          id: 'service',
          amount: 8,
          probability: 0.25,
          unit: [{ baseUnitId: 'item', exponent: 1 }],
        },
      ],
    })
    expect(flattenForBackend(result).outputs).toEqual({ 'custom:service': 0.5 })
  })
  it('preserves persistent port identities, input snapshots and trace through real modifiers', () => {
    const data: RecipeNodeData = {
      ...recipe,
      outputs: [{ category: 'item', id: 'plate', amount: 8, portId: 'dynamic:source:plate' }],
      active_modifiers: [
        {
          instance_id: 'chassis',
          definition_id: 'base_chassis_efficiency',
          uiState: { efficiency: 2 },
        },
        { instance_id: 'chance', definition_id: 'chance_output', uiState: { probability: 0.5 } },
        { instance_id: 'time', definition_id: 'time_multiplier', uiState: { multiplier: 0.5 } },
      ],
    }
    const before = structuredClone(data)
    const result = runModifierPipeline(data)
    expect(result.recipe_outputs[0]).toMatchObject({
      portId: 'dynamic:source:plate',
      quantity_amount: 8,
      amount: 2,
    })
    expect(
      result.trace.map(step => [
        step.instanceId,
        step.durationBefore,
        step.durationAfter,
        step.addedPorts,
        step.removedPorts,
      ]),
    ).toEqual([
      ['chassis', 4, 8, [], []],
      ['chance', 8, 8, [], []],
      ['time', 8, 4, [], []],
    ])
    expect(data).toEqual(before)
    expect(runModifierPipeline(data)).toEqual(result)
  })
  it('rejects unknown, incompatible and over-placed plugins rather than silently filtering them', () => {
    expect(() =>
      runModifierPipeline({
        ...recipe,
        active_modifiers: [{ instance_id: 'x', definition_id: 'missing', uiState: {} }],
      }),
    ).toThrow('Unknown modifier')
    expect(() =>
      runModifierPipeline({
        ...recipe,
        active_modifiers: [{ instance_id: 'x', definition_id: 'gt_parallel', uiState: {} }],
      }),
    ).toThrow('Incompatible')
    expect(() =>
      runModifierPipeline({
        ...gt,
        active_modifiers: [1, 2].map(i => ({
          instance_id: String(i),
          definition_id: 'gt_parallel',
          uiState: {},
        })),
      }),
    ).toThrow('Too many')
  })
  it('separates per-slot and per-machine catalyst occupancy during parallel scaling', () => {
    const result = runModifierPipeline({
      ...gt,
      inputs: [
        {
          category: 'item',
          id: 'tool',
          portId: 'tool',
          amount: 2,
          consumable: false,
          scaling: 'per_parallel_slot',
        },
        {
          category: 'item',
          id: 'chassis',
          portId: 'chassis',
          amount: 1,
          consumable: false,
          scaling: 'per_installed_machine',
        },
      ],
      active_modifiers: [
        { instance_id: 'p', definition_id: 'gt_parallel', uiState: { parallelLimit: 4 } },
      ],
    })
    expect(result.bom_occupancy.map(o => [o.basis, o.amount])).toEqual([
      ['per_parallel_slot', 8],
      ['per_installed_machine', 1],
    ])
    expect(result.recipe_inputs.every(p => p.amount === 0)).toBe(true)
  })
  it('does not resurrect explicitly deleted material ports or merge repeated utility resources', () => {
    expect(ensureRecipeDataShape({ ...recipe, base_inputs: [] }).base_inputs).toEqual([])
    const data = ensureRecipeDataShape({
      ...gt,
      base_utility_inputs: [
        {
          category: 'energy',
          id: 'gt_eu',
          amount: 32,
          _uid: 'utility-gt_energy',
          portId: 'power',
          utility_type: 'energy:gt_eu',
        },
        { category: 'energy', id: 'gt_eu', amount: 7, portId: 'separate' },
      ],
    })
    expect(data.base_utility_inputs.map(p => p.portId)).toEqual(['power', 'separate'])
  })
  it('invalidates cache identity for environment, recipe and built-in version changes', () => {
    const base = computationKey(recipe, DEFAULT_UNIT_SNAPSHOT)
    expect(computationKey(recipe, { ...DEFAULT_UNIT_SNAPSHOT, ticksPerSecond: 40 })).not.toBe(base)
    expect(computationKey({ ...recipe, duration_seconds: 5 }, DEFAULT_UNIT_SNAPSHOT)).not.toBe(base)
    const definition = fixtureValue(modifierRegistry.time_multiplier)
    const version = definition.version
    try {
      definition.version++
      expect(computationKey(recipe, DEFAULT_UNIT_SNAPSHOT)).not.toBe(base)
    } finally {
      definition.version = version
    }
  })
  it.each([0, NaN, Infinity])('rejects invalid cycle %s', duration_seconds => {
    expect(() => runModifierPipeline({ ...recipe, duration_seconds })).toThrow()
  })
})

it('keeps GT capacity and overclock results invariant under input energy prefixes', () => {
  const base = runModifierPipeline(gt)
  const prefixed = runModifierPipeline({
    ...gt,
    base_utility_inputs: [
      {
        category: 'energy',
        id: 'gt_eu',
        utility_type: 'energy:gt_eu',
        _uid: 'utility-gt_energy',
        amount: 0.032,
        time_base: 'rate_per_tick',
        unit: [{ baseUnitId: 'EU', prefixId: 'k', exponent: 1 }],
      },
    ],
  })
  expect(prefixed.duration_seconds).toBe(base.duration_seconds)
  expect(fixtureValue(prefixed.utility_inputs[0]).amount).toBe(
    fixtureValue(base.utility_inputs[0]).amount,
  )
})

it.each([false, true])(
  'preserves equivalent energy declarations through perfect=%s overclocking',
  perfectOverclock => {
    const declarations = [
      { amount: 32, time_base: 'rate_per_tick' as const },
      { amount: 640, time_base: 'rate_per_sec' as const },
      { amount: 2560, time_base: 'per_cycle' as const },
    ]
    for (const declaration of declarations) {
      const result = runModifierPipeline({
        ...gt,
        recipe_type_configuration: { energyHatches: [{ tier: 'MV', amps: 1 }] },
        base_utility_inputs: [
          {
            category: 'energy',
            id: 'gt_eu',
            portId: 'power',
            _uid: 'utility-gt_energy',
            utility_type: 'energy:gt_eu',
            unit: [{ baseUnitId: 'EU', exponent: 1 }],
            ...declaration,
          },
        ],
        active_modifiers: [
          { instance_id: 'oc', definition_id: 'gt_overclocker', uiState: { perfectOverclock } },
        ],
      })
      expect(result.duration_seconds).toBe(perfectOverclock ? 1 : 2)
      expect(fixtureValue(result.utility_inputs[0]).amount).toBe(2560)
    }
  },
)

it.each(['', '   '])('rejects blank final resource identity %j', id => {
  expect(() =>
    runModifierPipeline({ ...recipe, outputs: [{ category: 'item', id, amount: 1 }] }),
  ).toThrow('must not be blank')
})

it('rejects probability underflow at normalization and modifier boundaries while preserving true zero', () => {
  const tiny = {
    ...recipe,
    outputs: [{ category: 'item', id: 'tiny', amount: 1e-200, probability: 1e-200 }],
  }
  expect(() => runModifierPipeline(tiny)).toThrow(/probability: underflow/)
  expect(
    fixtureValue(
      runModifierPipeline({
        ...tiny,
        outputs: [{ ...fixtureValue(tiny.outputs[0]), probability: 0 }],
      }).recipe_outputs[0],
    ).amount,
  ).toBe(0)
  const chance = {
    ...recipe,
    outputs: [{ category: 'item', id: 'tiny', amount: 1e-200 }],
    active_modifiers: [
      { instance_id: 'chance', definition_id: 'chance_output', uiState: { probability: 1e-200 } },
    ],
  }
  expect(() => runModifierPipeline(chance)).toThrow(/Chance tiny amount: underflow/)
})

it('requires canonical quantity on every pipeline output while accepting legacy computed consumers', () => {
  /** Actual pipeline return contract, including every grouped projection. */
  type Output = ReturnType<typeof runModifierPipeline>
  /** All resource collections emitted by the pipeline. */
  type Group = 'recipe_inputs' | 'recipe_outputs' | 'utility_inputs' | 'utility_outputs'
  expectTypeOf<Output>().toEqualTypeOf<ModifierPipelinePayload>()
  expectTypeOf<ReturnType<typeof previewModifierPipeline>>().toEqualTypeOf<Output>()
  expectTypeOf<Output[Group][number]>().toEqualTypeOf<PipelineResource>()
  expectTypeOf<Output['final_ports'][number]['port']>().toEqualTypeOf<PipelineResource>()
  expectTypeOf<PipelineResource>().toExtend<NormalizedResource>()
  expectTypeOf<PipelineResource['quantity_amount']>().toEqualTypeOf<number>()
  expectTypeOf<NormalizedResource>().not.toExtend<PipelineResource>()
  expectTypeOf<
    Resource & { is_utility: boolean; quantity_amount: undefined }
  >().not.toExtend<PipelineResource>()
  expectTypeOf<ComputedNodePayload>().not.toExtend<Output>()
  expectTypeOf<Output>().toExtend<ComputedNodePayload>()
  const legacy: NormalizedResource = {
    category: 'item',
    id: 'legacy',
    amount: 2,
    is_utility: false,
  }
  expect(legacy.quantity_amount).toBeUndefined()
})

it.each([0, 2000])(
  'retains canonical quantity %s across all groups independently of normalized rates',
  amount => {
    const port: Resource = {
      category: 'fluid',
      id: 'water',
      amount,
      unit: [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }],
      time_base: 'rate_per_tick',
    }
    const result = runModifierPipeline({
      ...recipe,
      inputs: [{ ...port, portId: 'in', consumable: false }],
      outputs: [{ ...port, portId: 'out', probability: 0.25 }],
      base_utility_inputs: [{ ...port, portId: 'utility-in', probability: 0 }],
      base_utility_outputs: [{ ...port, portId: 'utility-out' }],
    })
    expect(result.recipe_inputs.map(p => [p.quantity_amount, p.amount])).toEqual([
      [amount / 1000, 0],
    ])
    expect(result.recipe_outputs.map(p => [p.quantity_amount, p.amount])).toEqual([
      [amount / 1000, (amount / 1000) * 5],
    ])
    expect(result.utility_inputs.map(p => [p.quantity_amount, p.amount])).toEqual([
      [amount / 1000, 0],
    ])
    expect(result.utility_outputs.map(p => [p.quantity_amount, p.amount])).toEqual([
      [amount / 1000, (amount / 1000) * 20],
    ])
    expect(result.final_ports.map(({ port: p }) => p.quantity_amount)).toEqual(
      Array.from({ length: 4 }, () => amount / 1000),
    )
  },
)

describe('runtime utility time bases', () => {
  it('requires resolved time bases in context, baseline and replacement effects only', () => {
    /** Replacement effects share the runtime utility contract with their context. */
    type Effect = ReturnType<RecipeModifierDefinition['evaluate']>
    expectTypeOf<PipelineContext['utilityInputs'][number]['time_base']>().toEqualTypeOf<TimeBase>()
    expectTypeOf<PipelineContext['utilityOutputs'][number]['time_base']>().toEqualTypeOf<TimeBase>()
    expectTypeOf<
      PipelineContext['baseline']['utilityInputs'][number]['time_base']
    >().toEqualTypeOf<TimeBase>()
    expectTypeOf<
      PipelineContext['baseline']['utilityOutputs'][number]['time_base']
    >().toEqualTypeOf<TimeBase>()
    expectTypeOf<
      NonNullable<Effect['utilityInputs']>[number]['time_base']
    >().toEqualTypeOf<TimeBase>()
    expectTypeOf<
      NonNullable<Effect['utilityOutputs']>[number]['time_base']
    >().toEqualTypeOf<TimeBase>()
    expectTypeOf<RuntimeUtilityResource>().toExtend<Resource>()
    expectTypeOf<Resource>().not.toExtend<RuntimeUtilityResource>()
    const external: Resource = { category: 'fluid', id: 'water', amount: 12 }
    expect(external).not.toHaveProperty('time_base')
  })

  it.each([20, 40])(
    'preserves custom cycle semantics and GT tick declarations through all modifiers at %s TPS',
    ticksPerSecond => {
      const source: RecipeNodeData = {
        ...gt,
        base_utility_inputs: [
          { category: 'fluid', id: 'water', portId: 'custom-water', amount: 12 },
          { category: 'item', id: 'tool', portId: 'custom-tool', amount: 2, consumable: false },
        ],
        base_utility_outputs: [
          { category: 'fluid', id: 'water', portId: 'custom-output', amount: 16, probability: 0.2 },
        ],
        active_modifiers: [
          {
            instance_id: 'chassis',
            definition_id: 'base_chassis_efficiency',
            uiState: { efficiency: 2 },
          },
          {
            instance_id: 'parallel',
            definition_id: 'gt_parallel',
            uiState: { parallelLimit: '4' },
          },
          {
            instance_id: 'energy',
            definition_id: 'energy_multiplier',
            uiState: { multiplier: 0.5 },
          },
          { instance_id: 'oc', definition_id: 'gt_overclocker', uiState: {} },
          { instance_id: 'chance', definition_id: 'chance_output', uiState: { probability: 0.5 } },
          {
            instance_id: 'boost',
            definition_id: 'gt_probability_output',
            uiState: { 'boost:fluid:water': 0.1 },
          },
          { instance_id: 'time', definition_id: 'time_multiplier', uiState: { multiplier: 2 } },
        ],
      }
      const before = structuredClone(source)
      const encoded = JSON.stringify(source)
      const environment = { ...DEFAULT_UNIT_SNAPSHOT, ticksPerSecond }
      const shaped = ensureRecipeDataShape(source)
      const key = computationKey(shaped, environment)
      const spies = Object.values(modifierRegistry).map(definition =>
        vi.spyOn(definition, 'evaluate'),
      )
      try {
        const result = runModifierPipeline(source, environment)
        for (const spy of spies) {
          expect(spy).toHaveBeenCalledTimes(1)
          for (const [context] of spy.mock.calls) {
            for (const ports of [
              context.utilityInputs,
              context.utilityOutputs,
              context.baseline.utilityInputs,
              context.baseline.utilityOutputs,
            ]) {
              for (const port of ports)
                expect(port.time_base).toBe(
                  port.utility_type === 'energy:gt_eu' ? 'rate_per_tick' : 'per_cycle',
                )
            }
          }
        }
        expect(result.duration_seconds).toBe(8)
        expect(result.actual_parallel).toBe(4)
        expect(result.utility_inputs.find(port => port.id === 'gt_eu')).toMatchObject({
          amount: 512 * ticksPerSecond,
          time_base: 'rate_per_tick',
        })
        expect(result.utility_inputs.find(port => port.id === 'water')).toMatchObject({
          amount: 12,
          quantity_amount: 96,
          time_base: 'per_cycle',
        })
        expect(result.utility_outputs).toMatchObject([
          { amount: 3.2, quantity_amount: 64, probability: 0.4, time_base: 'per_cycle' },
        ])
        expect(result.bom_occupancy).toMatchObject([
          { amount: 4, resource: { portId: 'custom-tool', time_base: 'per_cycle' } },
        ])
        expect(result.cache_key).toBe(key)
        expect(previewModifierPipeline(source, environment)).toEqual(result)
        expect(source).toEqual(before)
        expect(JSON.stringify(source)).toBe(encoded)
        expect(ensureRecipeDataShape(source)).toEqual(shaped)
        expect(shaped.base_utility_inputs.find(port => port.id === 'water')).not.toHaveProperty(
          'time_base',
        )
        expect(shaped.base_utility_outputs[0]).not.toHaveProperty('time_base')
      } finally {
        for (const spy of spies) spy.mockRestore()
      }
    },
  )
})
