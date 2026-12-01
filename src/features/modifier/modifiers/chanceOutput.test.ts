import { describe, expect, it } from 'vitest'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import type { PipelineContext } from '../modifier.types'
import { chanceOutputModifier } from './chanceOutput'

const context: PipelineContext = {
  instanceId: 'chance',
  units: new UnitSystem(DEFAULT_UNIT_SNAPSHOT),
  actualParallel: 1,
  recipeInputs: [],
  recipeOutputs: [
    { category: 'item', id: 'plate', amount: 8 },
    { category: 'item', id: '7', amount: 4 },
    { category: 'item', id: 'Infinity', amount: 6 },
  ],
  utilityInputs: [],
  utilityOutputs: [{ category: 'fluid', id: 'water', amount: 10, time_base: 'per_cycle' }],
  durationSeconds: 1,
  machineStopped: false,
  typeConfiguration: {},
  baseline: {
    recipeInputs: [],
    recipeOutputs: [],
    utilityInputs: [],
    utilityOutputs: [],
    durationSeconds: 1,
  },
}

/** Evaluate chance output scaling without ingress validation.
 * @param targetResourceId - Raw persisted target value to inspect.
 * @returns Scaled recipe and utility output amounts.
 */
const evaluate = (targetResourceId: unknown) => {
  const effect = chanceOutputModifier.evaluate(context, { targetResourceId, probability: 0.5 })
  return {
    outputs: effect.recipeOutputs?.map(resource => resource.amount),
    utilities: effect.utilityOutputs?.map(resource => resource.amount),
  }
}

describe('chance output target fallback', () => {
  it.each([0, Number.NaN])(
    'treats falsy number %s as no target and scales everything',
    targetResourceId => {
      expect(evaluate(targetResourceId)).toEqual({ outputs: [4, 2, 3], utilities: [5] })
    },
  )

  it('keeps the original truthiness of Infinity by matching its string identity', () => {
    expect(evaluate(Number.POSITIVE_INFINITY)).toEqual({ outputs: [8, 4, 3], utilities: [10] })
  })

  it('keeps legal strings and nonzero numbers target-specific', () => {
    expect(evaluate('plate')).toEqual({ outputs: [4, 4, 6], utilities: [10] })
    expect(evaluate(7)).toEqual({ outputs: [8, 2, 6], utilities: [10] })
    expect(evaluate('')).toEqual({ outputs: [4, 2, 3], utilities: [5] })
  })
})
