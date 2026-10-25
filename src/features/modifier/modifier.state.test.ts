import { expect, it } from 'vitest'
import { modifierRegistry } from './modifier.registry'
import { createDefaultModifierState, patchModifierSchemaWithNodeResources } from './modifier.state'
import { runModifierPipeline } from './modifier.pipeline'
import type { RecipeNodeData } from '@/common/types/recipe'

it('offers the all-output state used by the pipeline alongside distinct resource choices', () => {
  const outputs = [{ category: 'item', id: 'plate', amount: 2 }, { category: 'fluid', id: 'plate', amount: 4 }]
  const definition = modifierRegistry.chance_output
  const patched = patchModifierSchemaWithNodeResources(definition, outputs)
  expect(patched.ui_schema.find(control => control.key === 'targetResourceId')?.options).toEqual(['', 'plate'])
  expect(definition.ui_schema.find(control => control.key === 'targetResourceId')?.options).toEqual([])
  const recipe: RecipeNodeData = {
    recipe_id: 'r', machine_name: 'R', system: 'custom', recipe_type_id: 'custom_generic',
    duration_seconds: 1, inputs: [], outputs, metadata: {},
    active_modifiers: [{ instance_id: 'chance', definition_id: 'chance_output', uiState: { ...createDefaultModifierState('chance_output'), probability: 0.5 } }],
  }
  expect(runModifierPipeline(recipe).recipe_outputs.map(port => port.amount)).toEqual([1, 2])
})

it('keeps nested default state independent between instances and the shared definition', () => {
  const definition = modifierRegistry.chance_output
  const original = definition.ui_schema
  try {
    definition.ui_schema = [{ key: 'nested', label: 'Nested', type: 'select', defaultValue: { values: [1] } }]
    const first = createDefaultModifierState(definition.id), second = createDefaultModifierState(definition.id)
    ;(first.nested as { values: number[] }).values.push(2)
    expect(second.nested).toEqual({ values: [1] })
    expect(definition.ui_schema[0].defaultValue).toEqual({ values: [1] })
  } finally { definition.ui_schema = original }
})
