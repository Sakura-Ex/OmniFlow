import { assert, expect, it } from 'vitest'
import { endpointNode } from '../../../fixtures/graphNodes'
import type { Resource } from '@/common/types/resource'
import { UnitSystem } from '@/common/units/UnitSystem'
import { mergeResourceRegistries } from '@/features/resource-registry/resourceDependencies'
import { encodeCanvasDocument, readCanvasDocument } from './canvasDocument'
import { createBlankDocument } from './createBlankDocument'
import { createExampleDocument } from './exampleDocuments'
import { planClipboardPaste, resolveClipboardPaste } from './clipboardPastePlan'

/** Build real codec inputs without relying on the current application's stores.
 * @param port - Declared quantity and structured unit.
 * @returns A complete source document with one endpoint.
 */
function sourceDocument(port: Partial<Resource> = {}) {
  const source = structuredClone(createBlankDocument())
  source.ui.nodes = [{ id: 'source', type: 'sourceNode', position: { x: 0, y: 0 }, data: { mode: 'limit',
    ports: [{ portId: 'ore', category: 'item', id: 'ore', amount: 7, time_base: 'rate_per_tick', unit: [{ baseUnitId: 'item', exponent: 1 }], ...port }] } }]
  return source
}

it('keeps ordinary paste silent and adds only actual unit/prefix dependencies without confirmation', () => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'bundle', exponent: 1 }] })
  source.environment.definitions = [...source.environment.definitions,
    { id: 'cargo', symbol: 'cargo', scale: 2 },
    { id: 'bundle', symbol: 'bundle', derived: [{ baseUnitId: 'cargo', prefixId: 'pack', exponent: 1 }] },
    { id: 'unused', symbol: 'unused', scale: 100 }]
  source.environment.prefixes = [...source.environment.prefixes, { id: 'pack', symbol: 'p', scale: 4 }, { id: 'unused', symbol: 'u', scale: 9 }]
  const target = structuredClone(createBlankDocument())
  const saved = encodeCanvasDocument(source), before = structuredClone({ saved, target })
  const plan = planClipboardPaste(saved, target)
  expect(plan.requiresConfirmation).toBe(false)
  expect(plan.missingUnits.map(item => item.id)).toEqual(['cargo', 'bundle'])
  expect(plan.missingPrefixes.map(item => item.id)).toEqual(['pack'])
  const result = resolveClipboardPaste(plan)
  expect(result.addedUnits).toEqual(['cargo', 'bundle'])
  expect(result.addedPrefixes).toEqual(['pack'])
  expect(new UnitSystem(result.document.environment).toRate(7, [{ baseUnitId: 'bundle', exponent: 1 }], 'rate_per_tick', 1)).toBe(1120)
  expect({ saved, target }).toEqual(before)
  expect(planClipboardPaste(encodeCanvasDocument(sourceDocument()), structuredClone(createBlankDocument())).requiresConfirmation).toBe(false)
})

it('does not prompt for valid unused source differences or import unrelated dictionary declarations', () => {
  const source = sourceDocument()
  source.environment.definitions = [...source.environment.definitions.map(item => item.id === 'EU' ? { ...item, scale: 19 } : item), { id: 'min', symbol: 'min', scale: 60, derived: [{ baseUnitId: 's', exponent: 1 }] }]
  source.registry.categories.unused = { ...source.registry.categories.item!, id: 'unused', base_unit: 'EU' }
  source.registry.entries['unused:x'] = { fullId: 'unused:x', displayName: 'unused' }
  const plan = planClipboardPaste(encodeCanvasDocument(source), structuredClone(createBlankDocument()))
  expect(plan.conflicts).toEqual([])
  expect(plan.requiresConfirmation).toBe(false)
  const result = resolveClipboardPaste(plan)
  expect(result.addedUnits).toEqual([])
  expect(result.document.registry.categories.unused).toBeUndefined()
  expect(result.document.registry.entries['unused:x']).toBeUndefined()
})

it('requires only TPS acceptance, keeps quantities/time inputs, and resolves ticks at the target TPS', () => {
  const source = sourceDocument(), target = structuredClone(createBlankDocument())
  target.environment = { ...target.environment, ticksPerSecond: 40 }
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  expect(plan.requiresConfirmation).toBe(true)
  expect(plan.conflicts).toEqual([])
  expect(plan.tpsChange).toEqual({ source: 20, target: 40 })
  expect(() => resolveClipboardPaste(plan)).toThrow('TPS')
  const result = resolveClipboardPaste(plan, { acceptTargetTps: true })
  const [port] = endpointNode(result.document.ui.nodes[0]).data.ports
  assert.isDefined(port)
  expect(port).toMatchObject({ amount: 7, time_base: 'rate_per_tick' })
  expect(result.document.environment.definitions.find(item => item.id === 'tick')?.scale).toBe(1 / 40)
  expect(new UnitSystem(result.document.environment).toRate(port.amount, port.unit!, 'rate_per_tick', 1)).toBe(280)
  expect(result.replacedUnits).toEqual([])
})

it.each(['current', 'source', 'rename'] as const)('honors %s unit choice and persists isolated derived dependencies', choice => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'bundle', exponent: 1 }] })
  source.environment.definitions = [...source.environment.definitions,
    { id: 'cargo', symbol: 'cargo', scale: 2 }, { id: 'bundle', symbol: 'bundle', derived: [{ baseUnitId: 'cargo', exponent: 1 }] }]
  const target = structuredClone(createBlankDocument())
  target.environment = { ...source.environment, definitions: source.environment.definitions.map(item => item.id === 'cargo' ? { ...item, scale: 5 } : item) }
  target.environment.definitions = [...target.environment.definitions, { id: 'existing', symbol: 'existing', derived: [{ baseUnitId: 'cargo', exponent: 1 }] }]
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  expect(plan.conflicts.map(item => [item.kind, item.id])).toEqual([['unit', 'cargo']])
  expect(() => resolveClipboardPaste(plan)).toThrow('cargo')
  const result = resolveClipboardPaste(plan, { units: { cargo: choice } })
  const reopened = readCanvasDocument(JSON.parse(JSON.stringify(encodeCanvasDocument(result.document)))).document
  const port = endpointNode(reopened.ui.nodes[0]).data.ports[0]
  assert.isDefined(port)
  expect(port.amount).toBe(7)
  expect(new UnitSystem(reopened.environment).toRate(7, port.unit!, 'rate_per_sec', 1)).toBe(choice === 'current' ? 35 : 14)
  expect(result.replacedUnits).toEqual(choice === 'source' ? ['cargo'] : [])
  expect(new UnitSystem(reopened.environment).toRate(1, [{ baseUnitId: 'existing', exponent: 1 }], 'rate_per_sec', 1)).toBe(choice === 'source' ? 2 : 5)
  if (choice === 'rename') {
    expect(result.addedUnits).toEqual(['cargo:clipboard', 'bundle:clipboard'])
    expect(port.unit).toEqual([{ baseUnitId: result.unitIds.bundle, exponent: 1 }])
    expect(new UnitSystem(reopened.environment).toRate(1, [{ baseUnitId: 'bundle', exponent: 1 }], 'rate_per_sec', 1)).toBe(5)
  }
})

it.each(['current', 'source', 'rename'] as const)('honors %s prefix choice including derived-unit isolation', choice => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'mass', exponent: 1 }], displayUnit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }, { baseUnitId: 's', exponent: -1 }] })
  source.environment.definitions = [...source.environment.definitions, { id: 'mass', symbol: 'mass', derived: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] }]
  const target = structuredClone(createBlankDocument())
  target.environment = { ...source.environment, prefixes: source.environment.prefixes.map(item => item.id === 'k' ? { ...item, scale: 2048 } : item) }
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  const result = resolveClipboardPaste(plan, { prefixes: { k: choice } })
  const reopened = readCanvasDocument(encodeCanvasDocument(result.document)).document
  const port = endpointNode(reopened.ui.nodes[0]).data.ports[0]
  assert.isDefined(port)
  expect(new UnitSystem(reopened.environment).toRate(port.amount, port.unit!, 'rate_per_sec', 1)).toBe(7 * (choice === 'current' ? 2048 : 1000))
  expect(result.replacedPrefixes).toEqual(choice === 'source' ? ['k'] : [])
  if (choice === 'rename') {
    expect(result.addedPrefixes).toEqual(['k:clipboard'])
    expect(result.addedUnits).toEqual(['mass:clipboard'])
    expect(port.displayUnit?.[0]?.prefixId).toBe('k:clipboard')
  }
})

it('keeps receiver dictionary presentation without dropping source structured units or changing shared merge rules', () => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] })
  source.registry.entries['item:ore'] = { fullId: 'item:ore', displayName: 'Source ore' }
  source.registry.overrides['item:ore'] = { unit_override: 'kg' }
  const target = structuredClone(createBlankDocument())
  target.registry.categories.item = { ...target.registry.categories.item!, base_unit: 'mB', displayName: 'Target category' }
  target.registry.overrides['item:ore'] = { unit_override: 'EU' }
  target.registry.entries['item:ore'] = { fullId: 'item:ore', displayName: 'Target ore' }
  target.registry.entries['item:existing'] = { fullId: 'item:existing', displayName: 'Existing' }
  expect(() => mergeResourceRegistries(target.registry, source.registry)).toThrow()
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  expect(plan.requiresConfirmation).toBe(false)
  const result = resolveClipboardPaste(plan)
  expect(result.document.registry).toEqual(target.registry)
  expect(endpointNode(result.document.ui.nodes[0]).data.ports[0]?.unit).toEqual([{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }])
})

it('persists renamed fixed utility units in overrides through the actual codec and repeated normalization', () => {
  const source = createExampleDocument('simple'), target = structuredClone(createBlankDocument())
  target.environment.definitions = target.environment.definitions.map(item => item.id === 'EU' ? { ...item, scale: 8 } : item)
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  const result = resolveClipboardPaste(plan, { units: { EU: 'rename' } })
  let saved = encodeCanvasDocument(result.document)
  for (let round = 0; round < 2; round++) {
    const reopened = readCanvasDocument(JSON.parse(JSON.stringify(saved))).document
    const recipe = reopened.domain.recipes['node-2']
    assert.isDefined(recipe)
    expect(recipe.recipe_type_utility_overrides?.['utility-gt_energy']?.unit).toEqual([{ baseUnitId: result.unitIds.EU, exponent: 1 }])
    expect(recipe.base_utility_inputs?.find(port => port._uid === 'utility-gt_energy')?.unit).toEqual([{ baseUnitId: result.unitIds.EU, exponent: 1 }])
    expect(recipe.recipe_type_parameters).toEqual(source.domain.recipes['node-2']?.recipe_type_parameters)
    expect(recipe.base_duration_seconds).toBe(source.domain.recipes['node-2']?.base_duration_seconds)
    saved = encodeCanvasDocument(reopened)
  }
})

it('keeps incomplete networks and existing repair diagnostics editable without compilation or solving', () => {
  const source = sourceDocument()
  source.ui.edges = [{ id: 'unresolved', source: 'source', target: 'missing', data: { portIssue: 'missing target' } }]
  const result = resolveClipboardPaste(planClipboardPaste(encodeCanvasDocument(source), structuredClone(createBlankDocument())))
  expect(result.document.ui.edges).toEqual(source.ui.edges)
})

it('avoids rename collisions and does not add source dependencies cut off by a current-definition choice', () => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'cargo', exponent: 1 }] })
  source.environment.definitions = [...source.environment.definitions, { id: 'cargo', symbol: 'cargo', derived: [{ baseUnitId: 'private', exponent: 1 }] }, { id: 'private', symbol: 'private' }]
  const target = structuredClone(createBlankDocument())
  target.environment.definitions = [...target.environment.definitions, { id: 'cargo', symbol: 'cargo' }, { id: 'cargo:clipboard', symbol: 'existing' }]
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  expect(resolveClipboardPaste(plan, { units: { cargo: 'current' } }).addedUnits).toEqual([])
  const result = resolveClipboardPaste(plan, { units: { cargo: 'rename' } })
  expect(result.unitIds.cargo).toBe('cargo:clipboard:2')
  expect(result.addedUnits).toEqual(['cargo:clipboard:2', 'private'])
})

it('rejects real DTO/definition errors and cyclic author choices without mutating either input', () => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'a', exponent: 1 }] })
  source.environment.definitions = [...source.environment.definitions, { id: 'a', symbol: 'a', derived: [{ baseUnitId: 'b', exponent: 1 }] }, { id: 'b', symbol: 'b' }]
  const target = structuredClone(createBlankDocument())
  target.environment.definitions = [...target.environment.definitions, { id: 'a', symbol: 'a' }, { id: 'b', symbol: 'b', derived: [{ baseUnitId: 'a', exponent: 1 }] }]
  const saved = encodeCanvasDocument(source), before = structuredClone({ saved, target })
  expect(() => planClipboardPaste({ ...saved, version: 8 }, target)).toThrow()
  expect(() => planClipboardPaste({ ...saved, environment: { ...saved.environment, prefixes: [...saved.environment.prefixes, ...saved.environment.prefixes] } }, target)).toThrow('Duplicate')
  const plan = planClipboardPaste(saved, target)
  expect(() => resolveClipboardPaste(plan, { units: { a: 'source', b: 'current' } })).toThrow('Cyclic')
  expect({ saved, target }).toEqual(before)
})

it('persists prefix isolation on fixed utility overrides rather than only expanded recipe ports', () => {
  const source = createExampleDocument('simple'), target = structuredClone(createBlankDocument())
  const recipe = source.domain.recipes['node-2']
  assert.isDefined(recipe)
  recipe.recipe_type_utility_overrides = { ...recipe.recipe_type_utility_overrides,
    'utility-gt_energy': { ...recipe.recipe_type_utility_overrides?.['utility-gt_energy'], unit: [{ baseUnitId: 'EU', prefixId: 'k', exponent: 1 }] } }
  target.environment.prefixes = target.environment.prefixes.map(item => item.id === 'k' ? { ...item, scale: 2048 } : item)
  const result = resolveClipboardPaste(planClipboardPaste(encodeCanvasDocument(source), target), { prefixes: { k: 'rename' } })
  const reopened = readCanvasDocument(encodeCanvasDocument(result.document)).document
  expect(result.addedPrefixes).toEqual(['k:clipboard'])
  expect(reopened.domain.recipes['node-2']?.recipe_type_utility_overrides?.['utility-gt_energy']?.unit).toEqual([{ baseUnitId: 'EU', prefixId: 'k:clipboard', exponent: 1 }])
})
