import { fixtureValue } from '../../../fixtures/assertions'
import { expect, it } from 'vitest'
import { modifierRegistry } from './modifier.registry'
import { createDefaultModifierState, patchModifierSchemaWithNodeResources } from './modifier.state'
import { runModifierPipeline } from './modifier.pipeline'
import type { RecipeNodeData } from '@/common/types/recipe'

it('offers the all-output state used by the pipeline alongside distinct resource choices', () => {
  const outputs = [
    { category: 'item', id: 'plate', amount: 2 },
    { category: 'fluid', id: 'plate', amount: 4 },
  ]
  const definition = modifierRegistry.chance_output
  const patched = patchModifierSchemaWithNodeResources(fixtureValue(definition), outputs)
  expect(patched.ui_schema.find(control => control.key === 'targetResourceId')?.options).toEqual([
    '',
    'plate',
  ])
  expect(
    fixtureValue(definition).ui_schema.find(control => control.key === 'targetResourceId')?.options,
  ).toEqual([])
  const recipe: RecipeNodeData = {
    recipe_id: 'r',
    machine_name: 'R',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    duration_seconds: 1,
    inputs: [],
    outputs,
    metadata: {},
    active_modifiers: [
      {
        instance_id: 'chance',
        definition_id: 'chance_output',
        uiState: { ...createDefaultModifierState('chance_output'), probability: 0.5 },
      },
    ],
  }
  expect(runModifierPipeline(recipe).recipe_outputs.map(port => port.amount)).toEqual([1, 2])
})

it('keeps editable built-in settings independent between instances and the shared definition', () => {
  const first = createDefaultModifierState('time_multiplier')
  const second = createDefaultModifierState('time_multiplier')
  first.multiplier = 3
  expect(second.multiplier).toBe(1)
  expect(createDefaultModifierState('time_multiplier').multiplier).toBe(1)
  expect(
    fixtureValue(fixtureValue(modifierRegistry.time_multiplier).ui_schema[0]).defaultValue,
  ).toBe(1)
})
