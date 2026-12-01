import { expect, it } from 'vitest'
import type { Resource } from '@/common/types/resource'
import { ensureRecipeDataShape, toResource } from './modifier.normalize'

it('supplies missing draft port lists and preserves independently specified base ports', () => {
  const recipe = ensureRecipeDataShape({
    recipe_id: 'draft',
    machine_name: 'Draft',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    duration_seconds: 1,
    metadata: {},
    base_outputs: [{ category: 'item', id: 'ore', amount: 1 }],
  })
  expect(recipe.inputs).toEqual([])
  expect(recipe.outputs).toEqual([])
  expect(recipe.base_inputs).toEqual([])
  expect(recipe.base_outputs).toMatchObject([{ category: 'item', id: 'ore', amount: 1 }])
})

it.each<{ port: Partial<Resource>; id: string }>([
  { port: { category: 'fluid', amount: 2 }, id: '' },
  { port: { category: 'fluid', id: '', amount: 2 }, id: '' },
  { port: { category: 'fluid', id: 'water', amount: 2 }, id: 'water' },
])('preserves incomplete or explicit resource identity: $id', ({ port, id }) => {
  const resource = toResource(port)
  expect(resource.id).toBe(id)
  expect(resource.category).toBe('fluid')
  expect(resource.amount).toBe(2)
})

it('keeps a missing draft amount invalid instead of silently supplying zero', () => {
  expect(toResource({ category: 'fluid', id: 'water' }).amount).toBeNaN()
})
