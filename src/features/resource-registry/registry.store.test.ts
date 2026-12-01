import { fixtureValue } from '../../../fixtures/assertions'
import { buildResourceId, parseResourceId } from '@/common/utils/resourceId'
import { afterEach, expect, it } from 'vitest'
import { useGlobalResourceTable } from './registry.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { UnitSystem } from '@/common/units/UnitSystem'
import { formatPreviewRate } from './registry.units'

const initial = useGlobalResourceTable.getState()
const environment = useSettingsStore.getState().units
/**
 * Clone the baseline registry for tests that change draft state.
 * @returns A mutable copy of the initial categories, overrides, and entries.
 */
const snapshot = () =>
  structuredClone({
    categories: initial.categories,
    overrides: initial.overrides,
    entries: initial.entries,
  })
afterEach(() => {
  useGlobalResourceTable.getState().restore(snapshot())
  useSettingsStore.getState().setEnvironment(environment)
})

it('commits a registry batch once and keeps repeated apply stable', () => {
  const draft = snapshot()
  draft.categories.custom = {
    id: 'custom',
    displayName: 'Custom',
    base_unit: 'widgets',
    preferred_time_base: 'per_cycle',
    themeColor: 'blue',
  }
  draft.overrides['custom:ore'] = { unit_override: 'ore-unit' }
  let changes = 0
  const unsubscribe = useGlobalResourceTable.subscribe(() => changes++)
  try {
    useGlobalResourceTable.getState().apply(draft)
    expect(changes).toBe(1)
    expect(useGlobalResourceTable.getState().resolve('custom:ore').unit).toBe('ore-unit')
    expect(useSettingsStore.getState().units.definitions.some(d => d.symbol === 'ore-unit')).toBe(
      true,
    )
    useGlobalResourceTable.getState().apply(draft)
    expect(useGlobalResourceTable.getState().categories).toEqual(draft.categories)
    draft.categories.custom.displayName = 'Uncommitted'
    expect(fixtureValue(useGlobalResourceTable.getState().categories.custom).displayName).toBe(
      'Custom',
    )
  } finally {
    unsubscribe()
  }
})

it('rejects unfinished identities before mutating registry or unit definitions', () => {
  const draft = snapshot()
  draft.categories.__new_draft = {
    ...fixtureValue(draft.categories.item),
    id: '__new_draft',
    base_unit: 'uncommitted-unit',
  }
  expect(() => useGlobalResourceTable.getState().apply(draft)).toThrow('identity')
  expect(useGlobalResourceTable.getState().categories).toEqual(initial.categories)
  expect(useSettingsStore.getState().units).toEqual(environment)
})

it('resolves unit overrides before category defaults and keeps unknown resources explicit', () => {
  const draft = snapshot()
  fixtureValue(draft.categories.item).base_unit = 'g'
  draft.overrides['item:ore'] = { unit_override: 'kg' }
  draft.overrides['unknown:ore'] = { unit_override: 'g' }
  useGlobalResourceTable.getState().apply(draft)
  const { resolve } = useGlobalResourceTable.getState()
  expect(resolve('item:ore').unit).toBe('kg')
  expect(resolve('item:dust').unit).toBe('g')
  expect(resolve('dust').unit).toBe('g')
  expect(resolve('unknown:ore').unit).toBe('g')
  expect(resolve('unknown:dust').unit).toBe('?')
})

it('formats canonical recipe previews with explicit dimensions and preserves unknown values', () => {
  const units = new UnitSystem({
    ...environment,
    definitions: [
      ...environment.definitions,
      { id: 'bucket', symbol: 'bucket', derived: [{ baseUnitId: 'L', exponent: 1 }], scale: 10 },
    ],
  })
  expect(formatPreviewRate(200, [{ baseUnitId: 'EU', exponent: 1 }], units)).toBe('200 EU/s')
  expect(formatPreviewRate(20, [{ baseUnitId: 'bucket', exponent: 1 }], units)).toBe('2 bucket/s')
  expect(formatPreviewRate(200, [{ baseUnitId: 'W', exponent: 1 }], units)).toBe('200 W')
  expect(formatPreviewRate(0, [{ baseUnitId: 'L', exponent: 1 }], units)).toBe('0 L/s')
  expect(formatPreviewRate(undefined, [{ baseUnitId: 'L', exponent: 1 }], units)).toBe('—')
  expect(formatPreviewRate(Number.NaN, [{ baseUnitId: 'L', exponent: 1 }], units)).toBe('—')
})

it.each(['apply', 'restore', 'addCategory', 'updateCategory'] as const)(
  'rejects ambiguous category through %s before any side effects',
  operation => {
    const state = useGlobalResourceTable.getState()
    const draft = snapshot()
    const bad = {
      ...fixtureValue(draft.categories.item),
      id: 'item:custom',
      base_unit: 'never-register',
    }
    draft.categories[bad.id] = bad
    /** Submit an invalid category identity through the selected store action. */
    const run = () => {
      if (operation === 'apply' || operation === 'restore') state[operation](draft)
      else if (operation === 'addCategory') state.addCategory(bad)
      else state.updateCategory('item', bad)
    }
    expect(run).toThrow()
    expect(useGlobalResourceTable.getState()).toBe(state)
    expect(useSettingsStore.getState().units).toEqual(environment)
  },
)
it('retains namespace IDs with distinct valid categories', () => {
  const state = useGlobalResourceTable.getState()
  state.addCategory({ ...fixtureValue(initial.categories.item), id: 'item_custom', base_unit: 'g' })
  state.setOverride('item:custom:ore', { unit_override: 'kg' })
  state.ensureEntry('item:custom:ore')
  expect(state.resolve('item:custom:ore').unit).toBe('kg')
  expect(state.resolve('item_custom:ore').unit).toBe('g')
})

it.each(['apply', 'restore', 'setOverride', 'ensureEntry', 'setEntry'] as const)(
  'rejects malformed full identity through %s without state or unit writes',
  operation => {
    const state = useGlobalResourceTable.getState()
    const draft = snapshot()
    draft.overrides[':ore'] = { unit_override: 'never-register' }
    /** Submit an invalid resource identity through the selected registry operation. */
    const run = () => {
      if (operation === 'apply' || operation === 'restore') state[operation](draft)
      else if (operation === 'setOverride')
        state.setOverride(':ore', { unit_override: 'never-register' })
      else if (operation === 'ensureEntry') state.ensureEntry(':ore')
      else state.setEntry(':ore', { displayName: 'Invalid' })
    }
    expect(run).toThrow(/identity/)
    expect(useGlobalResourceTable.getState()).toBe(state)
    expect(useSettingsStore.getState().units).toEqual(environment)
  },
)

it.each(['apply', 'restore'] as const)('rejects mismatched entry identity in %s', operation => {
  const draft = snapshot()
  draft.entries['item:custom:ore'] = { fullId: 'item:other' }
  const state = useGlobalResourceTable.getState()
  expect(() => state[operation](draft)).toThrow(/identity/)
  expect(useGlobalResourceTable.getState()).toBe(state)
})

it('keeps the first-colon encoding contract and refuses ambiguous builders', () => {
  expect(buildResourceId('item', 'custom:ore')).toBe('item:custom:ore')
  expect(parseResourceId('item:custom:ore')).toEqual({ category: 'item', id: 'custom:ore' })
  expect(buildResourceId('item_custom', 'ore')).not.toBe('item:custom:ore')
  expect(() => buildResourceId('item:custom', 'ore')).toThrow(/category/)
})
