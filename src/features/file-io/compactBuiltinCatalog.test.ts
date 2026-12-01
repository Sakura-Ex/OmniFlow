import { fixtureValue } from '../../../fixtures/assertions'
import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { DEFAULT_RESOURCE_CATEGORIES } from '@/features/resource-registry/registry.defaults'
import { getCompactBuiltinCatalog } from './compactBuiltinCatalog'
import { CANVAS_DOCUMENT_VERSION, type PersistedCanvasDocument } from './compactDocument'
import exampleJson from '../../../fixtures/recipes/basic-library.json?raw'

// A fixed current-format file, deliberately independent of the catalog being tested.
const saved: PersistedCanvasDocument = {
  version: CANVAS_DOCUMENT_VERSION,
  environment: {
    ticksPerSecond: 20,
    definitions: ['s', 'J', 'item', 'tick', 'W', 'RF'],
    prefixes: ['k', 'mega'],
  },
  registry: { categories: ['item', 'energy', 'heat'], overrides: {}, entries: {} },
  networkConfiguration: { version: 1, ports: {}, machines: {} },
  ui: { nodes: [], edges: [], groups: [] },
  domain: { definitions: {}, recipes: {} },
}

/** Simulate a later application release changing, removing and adding defaults.
 * @returns That release's defaults and the freshly imported shared codecs.
 */
async function futureRelease() {
  const environment = structuredClone(DEFAULT_UNIT_SNAPSHOT)
  environment.definitions = [
    ...environment.definitions
      .filter(unit => unit.id !== 'RF')
      .map(unit => (unit.id === 'item' ? { ...unit, symbol: 'pieces', scale: 2 } : unit)),
    { id: 'future-unit', symbol: 'new' },
  ]
  environment.prefixes = [
    ...environment.prefixes
      .filter(prefix => prefix.id !== 'mega')
      .map(prefix => (prefix.id === 'k' ? { ...prefix, scale: 1024 } : prefix)),
    { id: 'future-prefix', symbol: 'new', scale: 8 },
  ]
  const categories = [
    ...structuredClone(DEFAULT_RESOURCE_CATEGORIES)
      .filter(category => category.id !== 'heat')
      .map(category =>
        category.id === 'item'
          ? { ...category, displayName: 'Pieces', base_unit: 'future-unit', themeColor: '#000000' }
          : category,
      ),
    {
      id: 'future-category',
      displayName: 'New',
      base_unit: 'future-unit',
      themeColor: '#ffffff',
      preferred_time_base: 'per_cycle' as const,
    },
  ]
  vi.resetModules()
  vi.doMock('@/common/units/defaults', async original => ({
    ...(await original<typeof import('@/common/units/defaults')>()),
    DEFAULT_UNIT_SNAPSHOT: environment,
  }))
  vi.doMock('@/features/resource-registry/registry.defaults', async original => ({
    ...(await original<typeof import('@/features/resource-registry/registry.defaults')>()),
    DEFAULT_RESOURCE_CATEGORIES: categories,
  }))
  return {
    environment,
    categories,
    ...(await import('./compactDocument')),
    ...(await import('./canvasDocument')),
  }
}

afterEach(() => {
  vi.doUnmock('@/common/units/defaults')
  vi.doUnmock('@/features/resource-registry/registry.defaults')
  vi.resetModules()
})

it('keeps old short-reference meanings and membership when runtime defaults change', async () => {
  const { readCanvasDocument, encodeCanvasDocument } = await futureRelease()
  const document = readCanvasDocument(saved).document
  expect(document.environment.definitions.find(unit => unit.id === 'item')).toEqual({
    id: 'item',
    symbol: '个',
  })
  expect(document.environment.definitions.find(unit => unit.id === 'RF')).toEqual({
    id: 'RF',
    symbol: 'RF',
  })
  expect(document.environment.prefixes).toEqual([
    { id: 'k', symbol: 'k', scale: 1000 },
    { id: 'mega', symbol: 'M', scale: 1000000 },
  ])
  expect(document.registry.categories.item).toEqual({
    id: 'item',
    displayName: '物品',
    base_unit: '个',
    themeColor: '#e5e7eb',
    preferred_time_base: 'per_cycle',
  })
  expect(fixtureValue(document.registry.categories.heat).base_unit).toBe('HU')
  expect(document.environment.definitions.map(unit => unit.id)).toEqual(
    saved.environment.definitions,
  )
  expect(Object.keys(document.registry.categories)).toEqual(saved.registry.categories)
  expect(encodeCanvasDocument(document)).toEqual({ ...saved, version: CANVAS_DOCUMENT_VERSION })
})

it('inlines changed same-ID definitions and new runtime defaults without changing the compact shape', async () => {
  const { environment, categories, readCanvasDocument, encodeCanvasDocument } =
    await futureRelease()
  const document = readCanvasDocument(saved).document
  document.environment = environment
  document.registry.categories = Object.fromEntries(
    categories.map(category => [category.id, category]),
  )
  const encoded = encodeCanvasDocument(document)
  expect(encoded.version).toBe(CANVAS_DOCUMENT_VERSION)
  expect(encoded.environment.definitions).toContainEqual({ id: 'item', symbol: 'pieces', scale: 2 })
  expect(encoded.environment.definitions).toContainEqual({ id: 'future-unit', symbol: 'new' })
  expect(encoded.environment.definitions).toContain('J')
  expect(encoded.environment.prefixes).toContainEqual({ id: 'k', symbol: 'k', scale: 1024 })
  expect(encoded.environment.prefixes).toContainEqual({
    id: 'future-prefix',
    symbol: 'new',
    scale: 8,
  })
  expect(encoded.registry.categories).toContainEqual(
    categories.find(category => category.id === 'item'),
  )
  expect(encoded.registry.categories).toContainEqual(
    categories.find(category => category.id === 'future-category'),
  )
  expect(encoded.environment.definitions).not.toContain('RF')
  expect(encoded.registry.categories).not.toContain('heat')
  expect(encodeCanvasDocument(readCanvasDocument(encoded).document)).toEqual(encoded)
})

it.each([20, 60])('resolves tick references using saved %s TPS', async ticksPerSecond => {
  const { readCanvasDocument, encodeCanvasDocument } = await futureRelease()
  const payload = structuredClone(saved)
  payload.environment.ticksPerSecond = ticksPerSecond
  const document = readCanvasDocument(payload).document
  expect(document.environment.definitions.find(unit => unit.id === 'tick')).toEqual({
    id: 'tick',
    symbol: 't',
    scale: 1 / ticksPerSecond,
    derived: [{ baseUnitId: 's', exponent: 1 }],
  })
  expect(encodeCanvasDocument(document)).toEqual({ ...payload, version: CANVAS_DOCUMENT_VERSION })
})

it('rejects unknown and duplicate references rather than consulting new runtime defaults', async () => {
  const { decodeCanvasDocument } = await futureRelease()
  for (const group of ['definitions', 'prefixes'] as const) {
    const unknown = structuredClone(saved)
    unknown.environment[group].push(group === 'definitions' ? 'future-unit' : 'future-prefix')
    expect(() => decodeCanvasDocument(unknown)).toThrow('Unknown built-in')
    const duplicate = structuredClone(saved)
    duplicate.environment[group].push(group === 'definitions' ? 's' : 'k')
    expect(() => decodeCanvasDocument(duplicate)).toThrow('Duplicate definition')
  }
  const unknown = structuredClone(saved)
  unknown.registry.categories.push('future-category')
  expect(() => decodeCanvasDocument(unknown)).toThrow('Unknown built-in')
  const duplicate = structuredClone(saved)
  duplicate.registry.categories.push('item')
  expect(() => decodeCanvasDocument(duplicate)).toThrow('Duplicate definition')
})

it('keeps the catalog private when a caller mutates a returned snapshot', () => {
  const first = getCompactBuiltinCatalog()
  fixtureValue(first.categories[0]).displayName = 'Changed'
  fixtureValue(first.environment.definitions[0]).symbol = 'Changed'
  expect(fixtureValue(getCompactBuiltinCatalog().categories[0]).displayName).toBe('物品')
  expect(fixtureValue(getCompactBuiltinCatalog().environment.definitions[0]).symbol).toBe('s')
})

it('uses the same frozen references for library backup restoration and re-export', async () => {
  const { parseRecipePackage, instantiateLibraryRecipe } =
    await import('@/features/recipe-library/recipePackage')
  const { exportRecipeLibrary } = await import('@/features/recipe-library/libraryBackup')
  const source = fixtureValue(parseRecipePackage(exampleJson).package)
  const template = fixtureValue(source.recipes[0])
  const entry = {
    id: 'record',
    sourceId: source.source.id,
    recipeId: template.id,
    name: 'Original',
    tags: [],
    createdAt: '2026-10-25T00:00:00.000Z',
    recipe: instantiateLibraryRecipe(template, 'template'),
    environment: source.environment,
    registry: source.registry,
    contentKey: '',
  }
  const text = exportRecipeLibrary({
    entries: [entry],
    heads: [{ key: JSON.stringify([entry.sourceId, entry.recipeId]), entryId: entry.id }],
  })
  await futureRelease()
  const later = await import('@/features/recipe-library/libraryBackup')
  const restored = later.parseLibraryBackup(text)
  expect(fixtureValue(restored.entries[0]).environment).toEqual(source.environment)
  expect(fixtureValue(restored.entries[0]).registry).toEqual(source.registry)
  expect(later.exportRecipeLibrary(restored)).toBe(text)
})
