import { expect, it } from 'vitest'
import packageText from '../../../fixtures/recipes/basic-library.json?raw'
import { parseRecipePackage } from './recipePackage'
import { previewRecipeImport } from './library'
import { buildRecipeProducerCatalog, filterRecipeProducers } from './recipeProducers'

/**
 * Prepare producer candidates from a valid package and an empty catalog.
 * @returns Library candidates for the producer lookup tests.
 */
const entries = () => {
  const parsed = parseRecipePackage(packageText)
  if (!parsed.package) throw new Error('Invalid test package')
  return previewRecipeImport(parsed.package, [], {
    entries: [],
    heads: [],
    issues: [],
    storage: { entryIds: [], sourceKeys: [] },
  }).rows.map(row => row.candidate)
}

it('finds producers by complete resource identity rather than matching consumers or ID fragments', () => {
  const source = entries(),
    before = structuredClone(source)
  const catalog = buildRecipeProducerCatalog(source)
  expect(
    filterRecipeProducers(source, catalog, '', 'item:example:dust').map(entry => entry.recipeId),
  ).toEqual(['crush-ore'])
  expect(filterRecipeProducers(source, catalog, '', 'fluid:example:dust')).toEqual([])
  expect(filterRecipeProducers(source, catalog, '', 'example:dust')).toEqual([])
  expect(filterRecipeProducers(source, catalog, 'GT', 'item:example:dust')).toEqual([])
  expect(filterRecipeProducers(source, catalog, 'CRUSH-ORE', 'item:example:dust')).toEqual([
    source[0],
  ])
  expect(filterRecipeProducers(source, catalog, 'example:dust', '')).toHaveLength(2)
  expect(source).toEqual(before)
})

it('indexes post-normalization positive outputs, excluding zero probability and nonconsumed quantities', () => {
  const [entry] = entries()
  const output = entry.recipe.base_outputs![0]
  entry.recipe.base_outputs = [
    { ...output, portId: 'positive', amount: 1e-12 },
    { ...output, portId: 'duplicate', amount: 2 },
    { ...output, portId: 'zero', id: 'zero', amount: 0 },
    { ...output, portId: 'chance', id: 'chance', probability: 0 },
    { ...output, portId: 'reusable', id: 'reusable', consumable: false },
  ]
  const catalog = buildRecipeProducerCatalog([entry])
  expect([...catalog.outputs.get(entry.id)!]).toEqual(['item:example:dust'])
  expect(catalog.resources.map(resource => resource.id)).toEqual(['item:example:dust'])
  entry.recipe.base_outputs[0].id = 'later'
  expect([...catalog.outputs.get(entry.id)!]).toEqual(['item:example:dust'])
})

it('includes utility outputs and their registered names without treating utility inputs as products', () => {
  const [entry] = entries()
  entry.recipe.base_utility_outputs = [
    {
      portId: 'heat-output',
      category: 'energy',
      id: 'heat',
      amount: 3,
      unit: [{ baseUnitId: 'J', exponent: 1 }],
      is_utility: true,
    },
  ]
  entry.recipe.base_utility_inputs = [
    {
      portId: 'heat-input',
      category: 'energy',
      id: 'fuel',
      amount: 2,
      unit: [{ baseUnitId: 'J', exponent: 1 }],
      is_utility: true,
    },
  ]
  entry.registry.entries['energy:heat'] = { fullId: 'energy:heat', displayName: '余热' }
  const catalog = buildRecipeProducerCatalog([entry])
  expect(catalog.outputs.get(entry.id)?.has('energy:heat')).toBe(true)
  expect(catalog.outputs.get(entry.id)?.has('energy:fuel')).toBe(false)
  expect(catalog.resources.find(resource => resource.id === 'energy:heat')?.name).toBe('余热')
})

it('uses modifier effects instead of merely finding declared output ports', () => {
  const [entry] = entries()
  entry.recipe.active_modifiers = [
    { instance_id: 'chance', definition_id: 'chance_output', uiState: { probability: 0 } },
  ]
  const catalog = buildRecipeProducerCatalog([entry])
  expect(catalog.unavailable).toEqual([])
  expect(filterRecipeProducers([entry], catalog, '', 'item:example:dust')).toEqual([])
  entry.recipe.active_modifiers[0].uiState.probability = 0.5
  const updated = buildRecipeProducerCatalog([entry])
  expect(filterRecipeProducers([entry], updated, '', 'item:example:dust')).toEqual([entry])
  expect(catalog.outputs.get(entry.id)?.size).toBe(0)
})

it('isolates invalid recipes and preserves access to them in unfiltered library browsing', () => {
  const source = entries()
  source[1].recipe.active_modifiers = [
    { instance_id: 'invalid', definition_id: 'missing', uiState: {} },
  ]
  const catalog = buildRecipeProducerCatalog(source)
  expect(catalog.unavailable).toHaveLength(1)
  expect(catalog.unavailable[0].entryId).toBe(source[1].id)
  expect(catalog.unavailable[0].reasons.join(' ')).toContain('missing')
  expect(filterRecipeProducers(source, catalog, '', 'item:example:dust')).toEqual([source[0]])
  expect(filterRecipeProducers(source, catalog, '', 'item:example:ingot')).toEqual([])
  expect(filterRecipeProducers(source, catalog, '', '')).toEqual(source)
})
