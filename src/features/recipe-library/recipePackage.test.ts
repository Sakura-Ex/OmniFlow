import examplePackage from '../../../fixtures/recipes/basic-library.json?raw'
import { assert, describe, expect, it } from 'vitest'
import { instantiateLibraryRecipe, parseRecipePackage } from './recipePackage'
import { runModifierPipeline } from '@/features/modifier/modifier.pipeline'
import type { RecipeLibraryRegistry, RecipePackageContext } from './recipePackage'

const recipe = () => ({ id: 'smelt', recipeType: { id: 'custom_generic' }, duration_seconds: 2, inputs: [{ resource: 'item:example:ore', amount: 1 }], outputs: [{ resource: 'item:example:ingot', amount: 1 }] })
const pack = (recipes: unknown[] = [recipe()], patch: Record<string, unknown> = {}) => JSON.stringify({ format: 'omniflow.recipe-library', schema_version: 1, source: { id: 'example:recipes' }, recipes, ...patch })

describe('recipe packages', () => {
  it.each([undefined, 'item', '个', 'g'])('compares declared resource units with retained overrides: %s', unit => {
    const initial = parseRecipePackage(pack()).package
    assert.isDefined(initial)
    const registry = structuredClone(initial.registry)
    registry.overrides['item:example:ore'] = { unit_override: 'item' }
    const before = structuredClone(registry)
    const result = parseRecipePackage(pack(undefined, {
      definitions: { resources: [{ id: 'item:example:ore', ...(unit === undefined ? {} : { unit }) }] },
    }), { registry })
    expect(registry).toEqual(before)
    if (unit === 'g') {
      expect(result.package).toBeUndefined()
      expect(result.issues.map(issue => ({ code: issue.code, path: issue.path, message: issue.message }))).toEqual([
        { code: 'DEFINITION_CONFLICT', path: '/definitions/resources/0/unit', message: 'Resource unit conflicts with available identity: item:example:ore' },
      ])
    } else {
      expect(result.issues).toEqual([])
      expect(result.package?.registry.overrides['item:example:ore']?.unit_override).toBe(unit ?? 'item')
      expect(result.package?.recipes).toHaveLength(1)
    }
  })
  it('resolves omitted definition defaults exactly like explicit empty definitions', () => {
    const omitted = parseRecipePackage(pack())
    expect(omitted.issues).toEqual([])
    expect(omitted.package?.recipes).toHaveLength(1)
    expect(omitted).toEqual(parseRecipePackage(pack(undefined, { definitions: {} })))
  })

  it.each(['category', 'entry'] as const)('rejects mismatched %s identity in the supplied registry context', kind => {
    const registry: RecipeLibraryRegistry = structuredClone(parseRecipePackage(pack()).package!.registry)
    if (kind === 'category') {
      registry.categories.item = { ...registry.categories.item!, id: 'other' }
    } else {
      registry.entries['item:ore'] = { fullId: 'item:other' }
    }
    const result = parseRecipePackage(pack(), { registry })
    expect(result.package).toBeUndefined()
    expect(result.issues).toEqual([expect.objectContaining({ code: 'INVALID_CONTEXT', path: '/registry', severity: 'error' })])
    expect(result.issues[0]?.message).toContain(kind === 'category' ? 'registry.categories["item"].id' : 'registry.entries["item:ore"].fullId')
  })

  it('loads the maintained ordinary/GT example with deterministic inferred units and type utilities', () => {
    const text = examplePackage
    const result = parseRecipePackage(text)
    expect(result.issues).toEqual([])
    expect(result.package?.recipes).toHaveLength(2)
    expect(parseRecipePackage(text)).toEqual(result)
    const gt = result.package!.recipes.find(entry => entry.recipe.recipe_type_id === 'gt_electric')!
    expect(gt.recipe.base_utility_inputs?.[0]).toMatchObject({ category: 'energy', amount: 32, time_base: 'rate_per_tick' })
    expect(result.package!.recipes[0].recipe.base_inputs?.[0].unit).toEqual([{ baseUnitId: 'item', exponent: 1 }])
    expect(result.package!.source.version).toBeUndefined()
  })

  it('scopes every material, utility and modifier identity to a new node without changing the template', () => {
    const result = parseRecipePackage(pack([{ ...recipe(), recipeType: { id: 'gt_electric', parameters: { eu_per_tick: 32 } } }]))
    const entry = result.package!.recipes[0], original = structuredClone(entry)
    const a = instantiateLibraryRecipe(entry, 'a'), b = instantiateLibraryRecipe(entry, 'b')
    const ports = (value: typeof a) => [...value.base_inputs!, ...value.base_outputs!, ...value.base_utility_inputs!, ...value.base_utility_outputs!].map(port => port.portId)
    expect(new Set([...ports(a), ...ports(b)]).size).toBe(ports(a).length + ports(b).length)
    expect(a.active_modifiers?.[0].instance_id).not.toBe(b.active_modifiers?.[0].instance_id)
    expect(a.base_utility_inputs?.[0]._uid).toBe('utility-gt_energy')
    expect(instantiateLibraryRecipe(entry, 'a')).toEqual(a)
    expect(entry).toEqual(original)
  })

  it('reports entry errors separately and retains valid entries for explicit exclusion', () => {
    const result = parseRecipePackage(pack([recipe(), { ...recipe(), id: 'bad', duration_seconds: 0 }]))
    expect(result.package?.recipes.map(entry => entry.id)).toEqual(['smelt'])
    expect(result.issues).toEqual([expect.objectContaining({ recipeKey: '["example:recipes","bad"]', path: '/recipes/1/duration_seconds' })])
  })

  it.each([
    ['unknown field', { ...recipe(), recipe_version: 1 }],
    ['unsupported semantics', { ...recipe(), inputs: [{ resource: 'item:ore', amount: 1, semantics: 'capacity' }] }],
    ['unsupported purpose', { ...recipe(), inputs: [{ resource: 'item:ore', amount: 1, purpose: 'material' }] }],
    ['unknown type', { ...recipe(), recipeType: { id: 'missing' } }],
    ['unknown type parameter', { ...recipe(), recipeType: { id: 'gt_electric', parameters: { voltage: 32 } } }],
    ['negative power', { ...recipe(), recipeType: { id: 'gt_electric', parameters: { eu_per_tick: -1 } } }],
    ['unknown category', { ...recipe(), inputs: [{ resource: 'missing:ore', amount: 1 }] }],
    ['missing category', { ...recipe(), inputs: [{ resource: 'ore', amount: 1 }] }],
    ['wrong unit', { ...recipe(), inputs: [{ resource: 'item:ore', amount: 1, unit: [{ baseUnitId: 'EU', exponent: 1 }] }] }],
    ['unknown unit field', { ...recipe(), inputs: [{ resource: 'item:ore', amount: 1, unit: [{ baseUnitId: 'item', exponent: 1, ignored: 1 }] }] }],
  ])('rejects %s without dropping its meaning', (_name, entry) => {
    const result = parseRecipePackage(pack([entry]))
    expect(result.issues.length).toBeGreaterThan(0)
    expect(result.package?.recipes).toEqual([])
  })

  it('requires distinct local keys for repeated resources and preserves their identity after port reordering', () => {
    const inputs = [{ resource: 'fluid:water', amount: 2 }, { resource: 'fluid:water', amount: 3 }]
    expect(parseRecipePackage(pack([{ ...recipe(), inputs }])).issues.map(issue => issue.code)).toContain('PORT_KEY_REQUIRED')
    const keyed = inputs.map((port, index) => ({ ...port, key: `usage-${index}` }))
    const first = parseRecipePackage(pack([{ ...recipe(), inputs: keyed }])).package!.recipes[0]
    const reordered = parseRecipePackage(pack([{ ...recipe(), inputs: [...keyed].reverse() }])).package!.recipes[0]
    expect(first.recipe.base_inputs?.map(port => port.portId)).toEqual(reordered.recipe.base_inputs?.map(port => port.portId).reverse())
    expect(parseRecipePackage(pack([{ ...recipe(), inputs: keyed.map(port => ({ ...port, key: 'same' })) }])).issues.map(issue => issue.code)).toContain('DUPLICATE_PORT_KEY')
  })

  it('rejects package identity duplication, missing dependencies, unknown protocol and executable type definitions', () => {
    const duplicate = parseRecipePackage(pack([recipe(), recipe()]))
    expect(duplicate.issues[0].code).toBe('DUPLICATE_RECIPE')
    expect(duplicate.issues[0].recipeKey).toBeUndefined()
    expect(duplicate.package).toBeUndefined()
    expect(parseRecipePackage(pack(undefined, { dependencies: [{ id: 'absent', version: '1' }] })).issues[0].code).toBe('MISSING_DEPENDENCY')
    expect(parseRecipePackage(pack(undefined, { schema_version: 2 })).package).toBeUndefined()
    expect(parseRecipePackage(pack(undefined, { definitions: { recipeTypes: [{ id: 'new' }] } })).issues[0].code).toBe('UNSUPPORTED_RECIPE_TYPES')
    expect(parseRecipePackage('{broken').issues[0].code).toBe('INVALID_JSON')
  })

  it('uses supplied TPS for per-tick ports and leaves per-cycle amounts tied to recipe duration', () => {
    const result = parseRecipePackage(pack([{ ...recipe(), inputs: [{ resource: 'item:ore', amount: 2, time_base: 'rate_per_tick' }] }], { definitions: { ticksPerSecond: 40 } }))
    expect(result.issues).toEqual([])
    const payload = runModifierPipeline(result.package!.recipes[0].recipe, result.package!.environment)
    expect(payload.recipe_inputs[0].amount).toBe(80)
    expect(payload.recipe_outputs[0].amount).toBe(0.5)
  })

  it('resolves closed custom unit/resource definitions and preserves them for later instantiation', () => {
    const definitions = { units: [{ id: 'widget', symbol: 'widget' }, { id: 'crate', symbol: 'crate', scale: 12, derived: [{ baseUnitId: 'widget', exponent: 1 }] }],
      categories: [{ id: 'custom', displayName: 'Widgets', base_unit: 'widget', themeColor: '#123456', preferred_time_base: 'per_cycle' }],
      resources: [{ id: 'custom:widgets', name: 'Widgets', unit: 'widget' }] }
    const result = parseRecipePackage(pack([{ ...recipe(), inputs: [{ resource: 'custom:widgets', amount: 2, unit: [{ baseUnitId: 'crate', exponent: 1 }] }] }], { definitions }))
    expect(result.issues).toEqual([])
    expect(result.package?.registry.entries['custom:widgets'].displayName).toBe('Widgets')
    expect(runModifierPipeline(result.package!.recipes[0].recipe, result.package!.environment).recipe_inputs[0].amount).toBe(12)
    expect(parseRecipePackage(pack(undefined, { definitions: { units: [{ id: 'bad', symbol: 'bad', derived: [{ baseUnitId: 'missing', exponent: 1 }] }] } })).issues[0].code).toBe('INVALID_UNIT_ENVIRONMENT')
    expect(parseRecipePackage(pack(undefined, { definitions: { units: [{ id: 'EU', symbol: 'Different' }] } })).issues[0].code).toBe('DEFINITION_CONFLICT')
  })

  it('enforces UTF-8 size, recipe, per-recipe and total port limits before expansion', () => {
    expect(parseRecipePackage(pack(), { limits: { bytes: 10 } }).issues[0].code).toBe('LIMIT_EXCEEDED')
    expect(parseRecipePackage(pack([recipe(), { ...recipe(), id: 'second' }]), { limits: { recipes: 1 } }).issues[0].code).toBe('LIMIT_EXCEEDED')
    expect(parseRecipePackage(pack(), { limits: { portsPerRecipe: 1 } }).issues[0].code).toBe('LIMIT_EXCEEDED')
    expect(parseRecipePackage(pack(), { limits: { totalPorts: 1 } }).issues[0].code).toBe('LIMIT_EXCEEDED')
  })

  it('aggregates package checks before attempting environment or individual recipe validation', () => {
    const result = parseRecipePackage(pack([recipe(), recipe()], {
      dependencies: [{ id: 'base', version: '2' }, { id: 'base', version: '2' }],
      definitions: { units: [{ id: 'broken', symbol: '?', derived: [{ baseUnitId: 'missing', exponent: 1 }] }] },
    }), { dependencies: { base: '1' }, limits: { recipes: 1, portsPerRecipe: 1, totalPorts: 3 } })
    expect(result).toEqual({ issues: [
      { code: 'LIMIT_EXCEEDED', path: '/recipes', message: 'Package exceeds 1 recipes', severity: 'error' },
      { code: 'MISSING_DEPENDENCY', path: '/dependencies/0', message: 'Missing dependency base at revision 2', severity: 'error' },
      { code: 'DUPLICATE_DEPENDENCY', path: '/dependencies/1/id', message: 'Duplicate dependency: base', severity: 'error' },
      { code: 'MISSING_DEPENDENCY', path: '/dependencies/1', message: 'Missing dependency base at revision 2', severity: 'error' },
      { code: 'LIMIT_EXCEEDED', path: '/recipes/0', message: 'Recipe exceeds 1 ports', severity: 'error' },
      { code: 'DUPLICATE_RECIPE', path: '/recipes/1/id', message: 'Duplicate source recipe identity: smelt', severity: 'error' },
      { code: 'LIMIT_EXCEEDED', path: '/recipes/1', message: 'Recipe exceeds 1 ports', severity: 'error' },
      { code: 'LIMIT_EXCEEDED', path: '/recipes', message: 'Package exceeds 3 total ports', severity: 'error' },
    ] })
  })

  it('retains all environment diagnostics and blocks recipe expansion on definition errors', () => {
    const result = parseRecipePackage(pack([{ ...recipe(), recipeType: { id: 'missing' } }], {
      definitions: {
        units: [{ id: 'EU', symbol: 'changed' }],
        categories: [{ id: 'custom', displayName: 'Custom', base_unit: 'missing', themeColor: 'red', preferred_time_base: 'per_cycle' }],
        resources: [{ id: 'absent:ore', unit: 'missing' }],
      },
    }))
    expect(result).toEqual({ issues: [
      { code: 'DEFINITION_CONFLICT', path: '/definitions/units/0', message: 'Definition conflicts with available identity: EU', severity: 'error' },
      { code: 'INVALID_CATEGORY_UNIT', path: '/definitions/categories', message: 'custom: Unknown or ambiguous unit: missing', severity: 'error' },
      { code: 'UNKNOWN_CATEGORY', path: '/definitions/resources/0', message: 'Unknown category: absent', severity: 'error' },
      { code: 'INVALID_RESOURCE_UNIT', path: '/definitions/resources/0/unit', message: 'Unknown or ambiguous unit: missing', severity: 'error' },
    ] })
  })

  it('isolates rejected templates while aggregating errors from both port directions', () => {
    const good = { ...recipe(), id: 'good' }
    const bad = {
      ...recipe(), id: 'bad',
      inputs: [{ resource: 'item:retained', amount: 1 }, { resource: 'missing:ore', amount: 1 }],
      outputs: [{ resource: 'item:ingot', amount: 1, unit: [{ baseUnitId: 'EU', exponent: 1 }] }],
    }
    const result = parseRecipePackage(pack([bad, good]))
    expect(result.issues).toEqual([
      { code: 'UNKNOWN_CATEGORY', path: '/recipes/0/inputs/1/resource', message: 'Unknown category: missing', recipeKey: '["example:recipes","bad"]', severity: 'error' },
      { code: 'INVALID_PORT_UNIT', path: '/recipes/0/outputs/0/unit', message: 'Incompatible units', recipeKey: '["example:recipes","bad"]', severity: 'error' },
    ])
    expect(result.package?.recipes).toEqual(parseRecipePackage(pack([good])).package?.recipes)
    expect(result.package?.registry.entries['item:retained']).toEqual({ fullId: 'item:retained' })
  })

  it('resolves dependencies, prefixes and package TPS without changing the supplied context', () => {
    const initial = parseRecipePackage(pack()).package!
    const context: RecipePackageContext = {
      environment: { ...initial.environment, ticksPerSecond: 40 }, registry: initial.registry,
      dependencies: { base: '1' }, limits: { definitions: 1 },
    }
    const before = structuredClone(context)
    const text = pack([{ ...recipe(), inputs: [{ resource: 'item:ore', amount: 2, unit: [{ baseUnitId: 'item', prefixId: 'dozen', exponent: 1 }], time_base: 'rate_per_tick' }] }], {
      dependencies: [{ id: 'base', version: '1' }],
      definitions: { ticksPerSecond: 60, prefixes: [{ id: 'dozen', symbol: 'doz', scale: 12 }] },
    })
    const result = parseRecipePackage(text, context)
    expect(result.issues).toEqual([])
    expect(context).toEqual(before)
    expect(result.package?.dependencies).toEqual([{ id: 'base', version: '1' }])
    expect(result.package?.environment.ticksPerSecond).toBe(60)
    const parsedPackage = result.package
    assert.isDefined(parsedPackage)
    const entry = parsedPackage.recipes[0]
    assert.isDefined(entry)
    const payload = runModifierPipeline(entry.recipe, parsedPackage.environment)
    expect(payload.recipe_inputs[0]?.amount).toBe(1440)
    expect(payload.recipe_outputs[0]?.amount).toBe(0.5)
  })

  it('accepts native rates without time_base and rejects double time declarations per entry', () => {
    const native = { resource: 'energy:power', amount: 32, unit: [{ baseUnitId: 'W', exponent: 1 }] }
    const result = parseRecipePackage(pack([
      { ...recipe(), id: 'bad', inputs: [{ ...native, time_base: 'rate_per_sec' }] },
      { ...recipe(), id: 'good', inputs: [native] },
    ], { definitions: { resources: [{ id: 'energy:power', unit: 'W' }] } }))
    expect(result.issues).toEqual([
      { code: 'INVALID_PORT_UNIT', path: '/recipes/0/inputs/0/unit', message: 'A native rate unit already declares time; omit time_base', recipeKey: '["example:recipes","bad"]', severity: 'error' },
    ])
    expect(result.package?.recipes.map(entry => entry.id)).toEqual(['good'])
    const parsedPackage = result.package
    assert.isDefined(parsedPackage)
    const entry = parsedPackage.recipes[0]
    assert.isDefined(entry)
    expect(entry.recipe.base_inputs?.[0]).toMatchObject({ unit: native.unit, time_base: 'rate_per_sec' })
    expect(runModifierPipeline(entry.recipe, parsedPackage.environment).recipe_inputs[0]?.amount).toBe(32)
  })

  it('counts every definition family and accepts the exact UTF-8 byte boundary', () => {
    const text = pack(undefined, { source: { id: 'example:recipes', name: '配方' } })
    const bytes = new TextEncoder().encode(text).byteLength
    expect(parseRecipePackage(text, { limits: { bytes } }).issues).toEqual([])
    expect(parseRecipePackage(text, { limits: { bytes: bytes - 1 } })).toEqual({ issues: [
      { code: 'LIMIT_EXCEEDED', path: '', message: `Package exceeds ${bytes - 1} UTF-8 bytes`, severity: 'error' },
    ] })
    expect(parseRecipePackage(pack(undefined, { definitions: {
      units: [{ id: 'widget', symbol: 'w' }], prefixes: [{ id: 'dozen', symbol: 'doz', scale: 12 }],
      categories: [{ id: 'custom', displayName: 'Widgets', base_unit: 'widget', themeColor: 'red', preferred_time_base: 'per_cycle' }],
      resources: [{ id: 'custom:widget' }], recipeTypes: [{ id: 'executable' }],
    } }), { limits: { definitions: 4 } })).toEqual({ issues: [
      { code: 'LIMIT_EXCEEDED', path: '/definitions', message: 'Package exceeds 4 definitions', severity: 'error' },
      { code: 'UNSUPPORTED_RECIPE_TYPES', path: '/definitions/recipeTypes', message: 'Custom executable recipe types are not supported; use a registered recipe type', severity: 'error' },
    ] })
  })
})

it.each(['item:custom', 'item_custom'])('checks package category declarations even if unused: %s', id => {
  const result = parseRecipePackage(pack([recipe()], { definitions: { categories: [{ id, displayName: 'Retained', base_unit: 'g', themeColor: 'red', preferred_time_base: 'per_cycle' }] } }))
  if (id.includes(':')) {
    expect(result.package).toBeUndefined()
    expect(result.issues.some(issue => issue.path === '/definitions/categories/0/id' && issue.message.includes(id))).toBe(true)
  } else {
    expect(result.issues).toEqual([])
    expect(result.package!.recipes[0]!.recipe.inputs[0]!.id).toBe('example:ore')
  }
})
