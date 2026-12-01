import { fixtureValue } from '../../../fixtures/assertions'
import { expect, it } from 'vitest'
import {
  mergeResourceRegistries,
  selectResourceRegistry,
  type ResourceRegistrySnapshot,
} from './resourceDependencies'

const category = {
  id: 'custom',
  displayName: 'Source category',
  base_unit: '个',
  themeColor: '#123456',
  preferred_time_base: 'per_cycle' as const,
}
const source: ResourceRegistrySnapshot = {
  categories: { custom: category },
  overrides: { 'custom:ore': { unit_override: '个' } },
  entries: { 'custom:ore': { fullId: 'custom:ore', displayName: 'Source ore' } },
}

it('selects only the referenced resource declarations without changing the source', () => {
  const registry = structuredClone(source)
  registry.entries['custom:unused'] = { fullId: 'custom:unused' }
  registry.overrides['custom:unused'] = { unit_override: 'EU' }
  const selected = selectResourceRegistry([{ category: 'custom', id: 'ore' }], registry)
  expect(selected).toEqual(source)
  fixtureValue(selected.categories.custom).displayName = 'Changed'
  expect(fixtureValue(registry.categories.custom).displayName).toBe('Source category')
})

it('keeps target presentation, fills missing names and permits identical declarations repeatedly', () => {
  const target = structuredClone(source)
  target.categories.custom = {
    ...category,
    displayName: 'Target category',
    themeColor: '#abcdef',
    preferred_time_base: 'rate_per_sec',
  }
  fixtureValue(target.entries['custom:ore']).displayName = 'Target ore'
  const merged = mergeResourceRegistries(target, source)
  expect(merged).toEqual(target)
  expect(mergeResourceRegistries(merged, source)).toEqual(merged)
  delete fixtureValue(target.entries['custom:ore']).displayName
  expect(
    fixtureValue(mergeResourceRegistries(target, source).entries['custom:ore']).displayName,
  ).toBe('Source ore')
})

it.each(['category', 'override'] as const)(
  'rejects semantic %s conflicts without changing either input',
  kind => {
    const target = structuredClone(source)
    if (kind === 'category') fixtureValue(target.categories.custom).base_unit = 'mB'
    else fixtureValue(target.overrides['custom:ore']).unit_override = 'EU'
    const before = structuredClone(target),
      incoming = structuredClone(source)
    expect(() => mergeResourceRegistries(target, source)).toThrow('当前文档不同')
    expect(target).toEqual(before)
    expect(source).toEqual(incoming)
  },
)
