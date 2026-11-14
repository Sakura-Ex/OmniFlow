import fc from 'fast-check'
import { expect, it } from 'vitest'
import type { RecipeNodeData } from '@/common/types/recipe'
import { flattenForBackend, runModifierPipeline } from './modifier.pipeline'

it('weights each named output exactly once and sums the rates for a shared resource', () => {
  const quantity = fc.integer({ min: 1, max: 4_000 }).map(value => value / 4)
  fc.assert(
    fc.property(
      fc.record({
        firstAmount: quantity,
        secondAmount: quantity,
        firstChance: fc.integer({ min: 1, max: 7 }).map(value => value / 16),
        secondChance: fc.integer({ min: 9, max: 15 }).map(value => value / 16),
        baseDuration: fc.integer({ min: 0, max: 6 }).map(exponent => 2 ** exponent),
        multiplier: fc.constantFrom(0.25, 0.5, 2, 4, 8),
      }),
      ({ firstAmount, secondAmount, firstChance, secondChance, baseDuration, multiplier }) => {
        const recipe: RecipeNodeData = {
          recipe_id: 'probabilistic-output',
          machine_name: 'Separator',
          system: 'custom',
          recipe_type_id: 'custom_generic',
          duration_seconds: baseDuration,
          inputs: [],
          outputs: [
            {
              portId: 'first',
              category: 'item',
              id: 'ore',
              amount: firstAmount,
              probability: firstChance,
            },
            {
              portId: 'second',
              category: 'item',
              id: 'ore',
              amount: secondAmount,
              probability: secondChance,
            },
          ],
          active_modifiers: [
            { instance_id: 'time', definition_id: 'time_multiplier', uiState: { multiplier } },
          ],
          metadata: {},
        }
        const before = structuredClone(recipe)
        const duration = baseDuration * multiplier
        const firstRate = (firstAmount * firstChance) / duration
        const secondRate = (secondAmount * secondChance) / duration

        const result = runModifierPipeline(recipe)
        expect(result.duration_seconds).toBe(duration)
        expect(result.trace).toMatchObject([
          {
            definitionId: 'time_multiplier',
            durationBefore: baseDuration,
            durationAfter: duration,
          },
        ])
        expect(result.final_ports).toMatchObject([
          {
            direction: 'output',
            port: {
              portId: 'first',
              amount: firstRate,
              quantity_amount: firstAmount,
              probability: firstChance,
            },
          },
          {
            direction: 'output',
            port: {
              portId: 'second',
              amount: secondRate,
              quantity_amount: secondAmount,
              probability: secondChance,
            },
          },
        ])
        expect(flattenForBackend(result)).toStrictEqual({
          inputs: {},
          outputs: { 'item:ore': firstRate + secondRate },
        })
        expect(runModifierPipeline(recipe)).toStrictEqual(result)
        expect(runModifierPipeline(recipe)).toStrictEqual(result)
        expect(recipe).toStrictEqual(before)
      },
    ),
    { seed: 19_410, numRuns: 120 },
  )
})
