import { fixtureValue } from '../../../fixtures/assertions'
import examplePackage from '../../../fixtures/recipes/basic-library.json?raw'
import { assert, describe, expect, it } from 'vitest'
import { instantiateLibraryRecipe, parseRecipePackage } from './recipePackage'
import { runModifierPipeline } from '@/features/modifier/modifier.pipeline'
import type { RecipeLibraryRegistry, RecipePackageContext } from './recipePackage'

/**
 * Create a two-second smelting recipe for package validation tests.
 * @returns A fresh recipe with one input and one output.
 */
const recipe = () => ({
  id: 'smelt',
  recipeType: { id: 'custom_generic' },
  duration_seconds: 2,
  inputs: [{ resource: 'item:example:ore', amount: 1 }],
  outputs: [{ resource: 'item:example:ingot', amount: 1 }],
})
/**
 * Serialize recipe fixtures inside a package envelope with optional field overrides.
 * @param recipes - Recipes to include in the package.
 * @param patch - Package fields to override for the test.
 * @returns Serialized package JSON.
 */
const pack = (recipes: unknown[] = [recipe()], patch: Record<string, unknown> = {}) =>
  JSON.stringify({
    format: 'omniflow.recipe-library',
    schema_version: 1,
    source: { id: 'example:recipes' },
    recipes,
    ...patch,
  })

describe('recipe packages', () => {
  it.each([
    Number.MIN_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER,
    Number.MIN_SAFE_INTEGER - 1,
    Number.MAX_SAFE_INTEGER + 1,
    0.5,
  ])('validates the declared unit exponent %s at its package location', exponent => {
    const unit = { id: 'custom', symbol: 'custom', derived: [{ baseUnitId: 'g', exponent }] }
    const result = parseRecipePackage(pack(undefined, { definitions: { units: [unit] } }))
    if (Number.isSafeInteger(exponent)) {
      expect(result.issues).toEqual([])
      expect(result.package?.environment.definitions).toContainEqual(unit)
    } else {
      expect(result.package).toBeUndefined()
      expect(result.issues.map(({ code, path }) => ({ code, path }))).toEqual([
        { code: 'INVALID_PACKAGE', path: '/definitions/units/0/derived/0/exponent' },
      ])
    }
  })

  it.each([
    { bytes: 0 },
    { recipes: -1 },
    { portsPerRecipe: 0.5 },
    { totalPorts: Number.NaN },
    { definitions: Number.POSITIVE_INFINITY },
    { bytes: Number.MAX_SAFE_INTEGER + 1 },
  ])('rejects invalid import bounds before decoding the document: %j', limits => {
    expect(parseRecipePackage('{broken', { limits })).toEqual({
      issues: [
        {
          code: 'INVALID_LIMITS',
          path: '',
          message: 'Import limits must be positive integers',
          severity: 'error',
        },
      ],
    })
  })

  it('locates untrusted recipe shapes in order and retains only the valid sibling', () => {
    const initial = parseRecipePackage(pack()).package
    assert.isDefined(initial)
    const context = { environment: initial.environment, registry: initial.registry }
    const before = structuredClone(context)
    const { recipeType, duration_seconds, inputs, outputs } = recipe()
    const result = parseRecipePackage(
      pack([
        null,
        false,
        42,
        'recipe',
        [],
        { recipeType, duration_seconds, inputs, outputs },
        { ...recipe(), id: 42 },
        { ...recipe(), id: 'bad-inputs', inputs: {} },
        { ...recipe(), id: 'bad-outputs', outputs: null },
        recipe(),
      ]),
      context,
    )
    expect(
      result.issues.map(({ code, severity, path, recipeKey }) => ({
        code,
        severity,
        path,
        recipeKey,
      })),
    ).toEqual([
      ...[0, 1, 2, 3, 4].map(index => ({
        code: 'INVALID_RECIPE',
        severity: 'error',
        path: `/recipes/${index}`,
        recipeKey: JSON.stringify(['example:recipes', String(index)]),
      })),
      {
        code: 'INVALID_RECIPE',
        severity: 'error',
        path: '/recipes/5/id',
        recipeKey: '["example:recipes","5"]',
      },
      {
        code: 'INVALID_RECIPE',
        severity: 'error',
        path: '/recipes/6/id',
        recipeKey: '["example:recipes","6"]',
      },
      {
        code: 'INVALID_RECIPE',
        severity: 'error',
        path: '/recipes/7/inputs',
        recipeKey: '["example:recipes","bad-inputs"]',
      },
      {
        code: 'INVALID_RECIPE',
        severity: 'error',
        path: '/recipes/8/outputs',
        recipeKey: '["example:recipes","bad-outputs"]',
      },
    ])
    expect(result.issues.every(issue => issue.message.length > 0)).toBe(true)
    expect(result.package).toEqual(initial)
    expect(context).toEqual(before)
  })

  it('bounds real arrays even when another port direction is malformed', () => {
    const result = parseRecipePackage(
      pack([
        { ...recipe(), id: 'bad-inputs', inputs: null, outputs: [null, null] },
        { ...recipe(), id: 'bad-outputs', inputs: [null, null], outputs: {} },
        recipe(),
      ]),
      { limits: { portsPerRecipe: 1, totalPorts: 5 } },
    )
    expect(result).toEqual({
      issues: [
        {
          code: 'LIMIT_EXCEEDED',
          path: '/recipes/0',
          message: 'Recipe exceeds 1 ports',
          severity: 'error',
        },
        {
          code: 'LIMIT_EXCEEDED',
          path: '/recipes/1',
          message: 'Recipe exceeds 1 ports',
          severity: 'error',
        },
        {
          code: 'LIMIT_EXCEEDED',
          path: '/recipes/2',
          message: 'Recipe exceeds 1 ports',
          severity: 'error',
        },
        {
          code: 'LIMIT_EXCEEDED',
          path: '/recipes',
          message: 'Package exceeds 5 total ports',
          severity: 'error',
        },
      ],
    })
  })

  it.each([
    {
      family: 'units',
      definition: { id: 'widget', symbol: 'w' },
      path: '/definitions/units/1/id',
      message: 'Duplicate definition: widget',
    },
    {
      family: 'prefixes',
      definition: { id: 'dozen', symbol: 'doz', scale: 12 },
      path: '/definitions/prefixes/1/id',
      message: 'Duplicate definition: dozen',
    },
    {
      family: 'categories',
      definition: {
        id: 'custom',
        displayName: 'Custom',
        base_unit: 'item',
        themeColor: 'red',
        preferred_time_base: 'per_cycle',
      },
      path: '/definitions/categories/1/id',
      message: 'Duplicate definition: custom',
    },
    {
      family: 'resources',
      definition: { id: 'item:declared', name: 'Declared' },
      path: '/definitions/resources/1',
      message: 'Duplicate resource: item:declared',
    },
  ])(
    'rejects duplicate $family declarations atomically, including identical content',
    ({ family, definition, path, message }) => {
      const initial = parseRecipePackage(pack()).package
      assert.isDefined(initial)
      const context = { environment: initial.environment, registry: initial.registry }
      const before = structuredClone(context)
      const result = parseRecipePackage(
        pack(undefined, { definitions: { [family]: [definition, definition] } }),
        context,
      )
      expect(result).toEqual({
        issues: [{ code: 'DUPLICATE_DEFINITION', path, message, severity: 'error' }],
      })
      expect(context).toEqual(before)
    },
  )

  it('retains ordered duplicate and conflict diagnostics across all definition families', () => {
    const initial = parseRecipePackage(pack()).package
    assert.isDefined(initial)
    const context = { environment: initial.environment, registry: initial.registry }
    const before = structuredClone(context)
    const result = parseRecipePackage(
      pack(undefined, {
        definitions: {
          units: [
            { id: 'widget', symbol: 'w' },
            { id: 'widget', symbol: 'changed' },
          ],
          prefixes: [
            { id: 'dozen', symbol: 'doz', scale: 12 },
            { id: 'dozen', symbol: 'doz', scale: 24 },
          ],
          categories: [
            {
              id: 'custom',
              displayName: 'Custom',
              base_unit: 'item',
              themeColor: 'red',
              preferred_time_base: 'per_cycle',
            },
            {
              id: 'custom',
              displayName: 'Changed',
              base_unit: 'item',
              themeColor: 'red',
              preferred_time_base: 'per_cycle',
            },
          ],
          resources: [
            { id: 'item:declared', name: 'Declared' },
            { id: 'item:declared', name: 'Changed' },
          ],
        },
      }),
      context,
    )
    expect(result).toEqual({
      issues: [
        {
          code: 'DUPLICATE_DEFINITION',
          path: '/definitions/units/1/id',
          message: 'Duplicate definition: widget',
          severity: 'error',
        },
        {
          code: 'DEFINITION_CONFLICT',
          path: '/definitions/units/1',
          message: 'Definition conflicts with available identity: widget',
          severity: 'error',
        },
        {
          code: 'DUPLICATE_DEFINITION',
          path: '/definitions/prefixes/1/id',
          message: 'Duplicate definition: dozen',
          severity: 'error',
        },
        {
          code: 'DEFINITION_CONFLICT',
          path: '/definitions/prefixes/1',
          message: 'Definition conflicts with available identity: dozen',
          severity: 'error',
        },
        {
          code: 'DUPLICATE_DEFINITION',
          path: '/definitions/categories/1/id',
          message: 'Duplicate definition: custom',
          severity: 'error',
        },
        {
          code: 'DEFINITION_CONFLICT',
          path: '/definitions/categories/1',
          message: 'Definition conflicts with available identity: custom',
          severity: 'error',
        },
        {
          code: 'DUPLICATE_DEFINITION',
          path: '/definitions/resources/1',
          message: 'Duplicate resource: item:declared',
          severity: 'error',
        },
        {
          code: 'DEFINITION_CONFLICT',
          path: '/definitions/resources/1',
          message: 'Resource name conflicts with available identity: item:declared',
          severity: 'error',
        },
      ],
    })
    expect(context).toEqual(before)
  })

  it('reuses identical retained unit, prefix and category definitions without modifying context', () => {
    const definitions = {
      units: [{ id: 'widget', symbol: 'w' }],
      prefixes: [{ id: 'dozen', symbol: 'doz', scale: 12 }],
      categories: [
        {
          id: 'custom',
          displayName: 'Custom',
          base_unit: 'widget',
          themeColor: 'red',
          preferred_time_base: 'per_cycle',
        },
      ],
    }
    const text = pack(undefined, { definitions })
    const initial = parseRecipePackage(text).package
    assert.isDefined(initial)
    const context = { environment: initial.environment, registry: initial.registry }
    const before = structuredClone(context)
    expect(parseRecipePackage(text, context)).toEqual({ package: initial, issues: [] })
    expect(context).toEqual(before)
  })

  it.each([
    {
      label: 'new unnamed',
      present: false,
      retained: undefined,
      incoming: undefined,
      expected: undefined,
      conflict: false,
    },
    {
      label: 'new named',
      present: false,
      retained: undefined,
      incoming: 'Ore',
      expected: 'Ore',
      conflict: false,
    },
    {
      label: 'fill unnamed',
      present: true,
      retained: undefined,
      incoming: 'Ore',
      expected: 'Ore',
      conflict: false,
    },
    {
      label: 'both unnamed',
      present: true,
      retained: undefined,
      incoming: undefined,
      expected: undefined,
      conflict: false,
    },
    {
      label: 'retain omitted name',
      present: true,
      retained: 'Ore',
      incoming: undefined,
      expected: 'Ore',
      conflict: false,
    },
    {
      label: 'same name',
      present: true,
      retained: 'Ore',
      incoming: 'Ore',
      expected: 'Ore',
      conflict: false,
    },
    {
      label: 'conflicting name',
      present: true,
      retained: 'Ore',
      incoming: 'Changed',
      expected: undefined,
      conflict: true,
    },
    {
      label: 'same empty name',
      present: true,
      retained: '',
      incoming: '',
      expected: '',
      conflict: false,
    },
    {
      label: 'empty retained name',
      present: true,
      retained: '',
      incoming: 'Ore',
      expected: undefined,
      conflict: true,
    },
    {
      label: 'empty incoming name',
      present: true,
      retained: 'Ore',
      incoming: '',
      expected: undefined,
      conflict: true,
    },
  ])(
    'preserves resource name boundaries: $label',
    ({ present, retained, incoming, expected, conflict }) => {
      const initial = parseRecipePackage(pack()).package
      assert.isDefined(initial)
      const context = { environment: initial.environment, registry: initial.registry }
      const id = 'item:declared'
      if (present)
        context.registry.entries[id] = {
          fullId: id,
          ...(retained === undefined ? {} : { displayName: retained }),
        }
      const before = structuredClone(context)
      const result = parseRecipePackage(
        pack(undefined, {
          definitions: {
            units: [{ id: 'widget', symbol: 'w' }],
            resources: [
              { id: 'item:staged', name: 'Staged' },
              { id, ...(incoming === undefined ? {} : { name: incoming }) },
            ],
          },
        }),
        context,
      )
      if (conflict) {
        expect(result).toEqual({
          issues: [
            {
              code: 'DEFINITION_CONFLICT',
              path: '/definitions/resources/1',
              message: 'Resource name conflicts with available identity: item:declared',
              severity: 'error',
            },
          ],
        })
      } else {
        expect(result.issues).toEqual([])
        expect(result.package?.recipes).toEqual(initial.recipes)
        expect(result.package?.registry.entries[id]).toEqual({
          fullId: id,
          ...(expected === undefined ? {} : { displayName: expected }),
        })
        expect(result.package?.registry.entries['item:staged']).toEqual({
          fullId: 'item:staged',
          displayName: 'Staged',
        })
      }
      expect(context).toEqual(before)
    },
  )

  it.each([undefined, 'item', '个', 'g'])(
    'compares declared resource units with retained overrides: %s',
    unit => {
      const initial = parseRecipePackage(pack()).package
      assert.isDefined(initial)
      const registry = structuredClone(initial.registry)
      registry.overrides['item:example:ore'] = { unit_override: 'item' }
      const before = structuredClone(registry)
      const result = parseRecipePackage(
        pack(undefined, {
          definitions: {
            resources: [{ id: 'item:example:ore', ...(unit === undefined ? {} : { unit }) }],
          },
        }),
        { registry },
      )
      expect(registry).toEqual(before)
      if (unit === 'g') {
        expect(result.package).toBeUndefined()
        expect(
          result.issues.map(issue => ({
            code: issue.code,
            path: issue.path,
            message: issue.message,
          })),
        ).toEqual([
          {
            code: 'DEFINITION_CONFLICT',
            path: '/definitions/resources/0/unit',
            message: 'Resource unit conflicts with available identity: item:example:ore',
          },
        ])
      } else {
        expect(result.issues).toEqual([])
        expect(result.package?.registry.overrides['item:example:ore']?.unit_override).toBe(
          unit ?? 'item',
        )
        expect(result.package?.recipes).toHaveLength(1)
      }
    },
  )
  it('resolves omitted definition defaults exactly like explicit empty definitions', () => {
    const omitted = parseRecipePackage(pack())
    expect(omitted.issues).toEqual([])
    expect(omitted.package?.recipes).toHaveLength(1)
    expect(omitted).toEqual(parseRecipePackage(pack(undefined, { definitions: {} })))
  })

  it.each(['category', 'entry'] as const)(
    'rejects mismatched %s identity in the supplied registry context',
    kind => {
      const registry: RecipeLibraryRegistry = structuredClone(
        fixtureValue(parseRecipePackage(pack()).package).registry,
      )
      if (kind === 'category') {
        registry.categories.item = { ...fixtureValue(registry.categories.item), id: 'other' }
      } else {
        registry.entries['item:ore'] = { fullId: 'item:other' }
      }
      const result = parseRecipePackage(pack(), { registry })
      expect(result.package).toBeUndefined()
      expect(result.issues).toEqual([
        expect.objectContaining({ code: 'INVALID_CONTEXT', path: '/registry', severity: 'error' }),
      ])
      expect(result.issues[0]?.message).toContain(
        kind === 'category'
          ? 'registry.categories["item"].id'
          : 'registry.entries["item:ore"].fullId',
      )
    },
  )

  it('loads the maintained ordinary/GT example with deterministic inferred units and type utilities', () => {
    const text = examplePackage
    const result = parseRecipePackage(text)
    expect(result.issues).toEqual([])
    expect(result.package?.recipes).toHaveLength(2)
    expect(parseRecipePackage(text)).toEqual(result)
    const gt = fixtureValue(
      fixtureValue(result.package).recipes.find(
        entry => entry.recipe.recipe_type_id === 'gt_electric',
      ),
    )
    expect(gt.recipe.base_utility_inputs?.[0]).toMatchObject({
      category: 'energy',
      amount: 32,
      time_base: 'rate_per_tick',
    })
    expect(
      fixtureValue(fixtureValue(fixtureValue(result.package).recipes[0]).recipe.base_inputs?.[0])
        .unit,
    ).toEqual([{ baseUnitId: 'item', exponent: 1 }])
    expect(fixtureValue(result.package).source.version).toBeUndefined()
  })

  it('isolates finite GT utility rate overflow after resolving valid package declarations', () => {
    const initial = parseRecipePackage(pack()).package
    assert.isDefined(initial)
    const context = { environment: initial.environment, registry: initial.registry }
    const before = structuredClone({ initial, context })
    const overflowing = {
      ...recipe(),
      id: 'overflow',
      recipeType: { id: 'gt_electric', parameters: { eu_per_tick: 1e308 } },
      inputs: [{ resource: 'item:overflow:ore', amount: 1 }],
      outputs: [{ resource: 'item:overflow:ingot', amount: 1 }],
    }
    const sibling = {
      ...recipe(),
      recipeType: { id: 'gt_electric', parameters: { eu_per_tick: 32 } },
    }
    const declarations = [overflowing, sibling]
    const text = pack(declarations)
    const control = parseRecipePackage(
      pack([
        { ...overflowing, recipeType: { id: 'gt_electric', parameters: { eu_per_tick: 32 } } },
        sibling,
      ]),
      context,
    )
    expect(control.issues).toEqual([])
    assert.isDefined(control.package)
    expect(control.package.recipes.map(entry => entry.id)).toEqual(['overflow', 'smelt'])

    // The finite type parameter passes parsing; only EU/tick -> EU/s exceeds binary64 range.
    const result = parseRecipePackage(text, context)
    expect(result.issues).toEqual([
      {
        code: 'INVALID_RECIPE',
        severity: 'error',
        path: '/recipes/0',
        recipeKey: '["example:recipes","overflow"]',
        message:
          'Resource "energy:gt_eu" at port "utility-gt_energy": Error: Rate normalization: overflow',
      },
    ])
    assert.isDefined(result.package)
    expect(result.package).toEqual({
      ...control.package,
      recipes: control.package.recipes.filter(entry => entry.id === sibling.id),
    })
    expect(result.package.registry.entries['item:overflow:ore']).toEqual({
      fullId: 'item:overflow:ore',
    })
    expect(result.package.registry.entries['item:overflow:ingot']).toEqual({
      fullId: 'item:overflow:ingot',
    })
    expect(parseRecipePackage(text, context)).toEqual(result)
    expect({ initial, context }).toEqual(before)
  })

  it('scopes every material, utility and modifier identity to a new node without changing the template', () => {
    const result = parseRecipePackage(
      pack([{ ...recipe(), recipeType: { id: 'gt_electric', parameters: { eu_per_tick: 32 } } }]),
    )
    const entry = fixtureValue(result.package).recipes[0],
      original = structuredClone(entry)
    const a = instantiateLibraryRecipe(fixtureValue(entry), 'a'),
      b = instantiateLibraryRecipe(fixtureValue(entry), 'b')
    /**
     * Collect stable port identities across the recipe and utility sides.
     * @param value - Recipe instance produced from the package.
     * @returns IDs in input, output, utility input, and utility output order.
     */
    const ports = (value: typeof a) =>
      [
        ...fixtureValue(value.base_inputs),
        ...fixtureValue(value.base_outputs),
        ...fixtureValue(value.base_utility_inputs),
        ...fixtureValue(value.base_utility_outputs),
      ].map(port => port.portId)
    const portIds = [...ports(a), ...ports(b)]
    for (const id of portIds) expect(id).toMatch(/\S/)
    expect(new Set(portIds).size).toBe(portIds.length)
    const aModifierId = fixtureValue(a.active_modifiers?.[0]).instance_id
    const bModifierId = fixtureValue(b.active_modifiers?.[0]).instance_id
    expect(aModifierId).toMatch(/\S/)
    expect(bModifierId).toMatch(/\S/)
    expect(aModifierId).not.toBe(bModifierId)
    expect(fixtureValue(a.base_utility_inputs?.[0])._uid).toBe('utility-gt_energy')
    expect(instantiateLibraryRecipe(fixtureValue(entry), 'a')).toEqual(a)
    expect(entry).toEqual(original)
  })

  it('reports entry errors separately and retains valid entries for explicit exclusion', () => {
    const result = parseRecipePackage(
      pack([recipe(), { ...recipe(), id: 'bad', duration_seconds: 0 }]),
    )
    expect(result.package?.recipes.map(entry => entry.id)).toEqual(['smelt'])
    expect(result.issues).toEqual([
      expect.objectContaining({
        recipeKey: '["example:recipes","bad"]',
        path: '/recipes/1/duration_seconds',
      }),
    ])
  })

  it.each([
    ['unknown field', { ...recipe(), recipe_version: 1 }],
    [
      'unsupported semantics',
      { ...recipe(), inputs: [{ resource: 'item:ore', amount: 1, semantics: 'capacity' }] },
    ],
    [
      'unsupported purpose',
      { ...recipe(), inputs: [{ resource: 'item:ore', amount: 1, purpose: 'material' }] },
    ],
    ['unknown type', { ...recipe(), recipeType: { id: 'missing' } }],
    [
      'unknown type parameter',
      { ...recipe(), recipeType: { id: 'gt_electric', parameters: { voltage: 32 } } },
    ],
    [
      'negative power',
      { ...recipe(), recipeType: { id: 'gt_electric', parameters: { eu_per_tick: -1 } } },
    ],
    ['unknown category', { ...recipe(), inputs: [{ resource: 'missing:ore', amount: 1 }] }],
    ['missing category', { ...recipe(), inputs: [{ resource: 'ore', amount: 1 }] }],
    [
      'wrong unit',
      {
        ...recipe(),
        inputs: [{ resource: 'item:ore', amount: 1, unit: [{ baseUnitId: 'EU', exponent: 1 }] }],
      },
    ],
    [
      'unknown unit field',
      {
        ...recipe(),
        inputs: [
          {
            resource: 'item:ore',
            amount: 1,
            unit: [{ baseUnitId: 'item', exponent: 1, ignored: 1 }],
          },
        ],
      },
    ],
  ])('rejects %s without dropping its meaning', (_name, entry) => {
    const result = parseRecipePackage(pack([entry]))
    expect(result.issues.length).toBeGreaterThan(0)
    expect(result.package?.recipes).toEqual([])
  })

  it('requires distinct local keys for repeated resources and preserves their identity after port reordering', () => {
    const inputs = [
      { resource: 'fluid:water', amount: 2 },
      { resource: 'fluid:water', amount: 3 },
    ]
    expect(
      parseRecipePackage(pack([{ ...recipe(), inputs }])).issues.map(issue => issue.code),
    ).toContain('PORT_KEY_REQUIRED')
    const keyed = inputs.map((port, index) => ({ ...port, key: `usage-${index}` }))
    const first = fixtureValue(parseRecipePackage(pack([{ ...recipe(), inputs: keyed }])).package)
      .recipes[0]
    const reversed = [...keyed].reverse()
    const reordered = fixtureValue(
      parseRecipePackage(pack([{ ...recipe(), inputs: reversed }])).package,
    ).recipes[0]
    const firstPorts = fixtureValue(fixtureValue(first).recipe.base_inputs)
    const reorderedPorts = fixtureValue(fixtureValue(reordered).recipe.base_inputs)
    expect(firstPorts).toHaveLength(2)
    expect(reorderedPorts).toHaveLength(2)
    const idsByKey = new Map(
      keyed.map(({ key, amount }, index) => {
        const port = fixtureValue(firstPorts[index])
        expect(port.amount).toBe(amount)
        const id = fixtureValue(port.portId)
        expect(id).toMatch(/\S/)
        return [key, id]
      }),
    )
    expect(new Set(idsByKey.values()).size).toBe(2)
    reversed.forEach(({ key, amount }, index) => {
      const port = fixtureValue(reorderedPorts[index])
      expect(port.amount).toBe(amount)
      expect(port.portId).toMatch(/\S/)
      expect(port.portId).toBe(fixtureValue(idsByKey.get(key)))
    })
    expect(
      parseRecipePackage(
        pack([{ ...recipe(), inputs: keyed.map(port => ({ ...port, key: 'same' })) }]),
      ).issues.map(issue => issue.code),
    ).toContain('DUPLICATE_PORT_KEY')
  })

  it('rejects package identity duplication, missing dependencies, unknown protocol and executable type definitions', () => {
    const duplicate = parseRecipePackage(pack([recipe(), recipe()]))
    expect(fixtureValue(duplicate.issues[0]).code).toBe('DUPLICATE_RECIPE')
    expect(fixtureValue(duplicate.issues[0]).recipeKey).toBeUndefined()
    expect(duplicate.package).toBeUndefined()
    expect(
      fixtureValue(
        parseRecipePackage(pack(undefined, { dependencies: [{ id: 'absent', version: '1' }] }))
          .issues[0],
      ).code,
    ).toBe('MISSING_DEPENDENCY')
    expect(parseRecipePackage(pack(undefined, { schema_version: 2 })).package).toBeUndefined()
    expect(
      fixtureValue(
        parseRecipePackage(pack(undefined, { definitions: { recipeTypes: [{ id: 'new' }] } }))
          .issues[0],
      ).code,
    ).toBe('UNSUPPORTED_RECIPE_TYPES')
    expect(fixtureValue(parseRecipePackage('{broken').issues[0]).code).toBe('INVALID_JSON')
  })

  it('uses supplied TPS for per-tick ports and leaves per-cycle amounts tied to recipe duration', () => {
    const result = parseRecipePackage(
      pack(
        [
          {
            ...recipe(),
            inputs: [{ resource: 'item:ore', amount: 2, time_base: 'rate_per_tick' }],
          },
        ],
        { definitions: { ticksPerSecond: 40 } },
      ),
    )
    expect(result.issues).toEqual([])
    const payload = runModifierPipeline(
      fixtureValue(fixtureValue(result.package).recipes[0]).recipe,
      fixtureValue(result.package).environment,
    )
    expect(fixtureValue(payload.recipe_inputs[0]).amount).toBe(80)
    expect(fixtureValue(payload.recipe_outputs[0]).amount).toBe(0.5)
  })

  it('resolves closed custom unit/resource definitions and preserves them for later instantiation', () => {
    const definitions = {
      units: [
        { id: 'widget', symbol: 'widget' },
        {
          id: 'crate',
          symbol: 'crate',
          scale: 12,
          derived: [{ baseUnitId: 'widget', exponent: 1 }],
        },
      ],
      categories: [
        {
          id: 'custom',
          displayName: 'Widgets',
          base_unit: 'widget',
          themeColor: '#123456',
          preferred_time_base: 'per_cycle',
        },
      ],
      resources: [{ id: 'custom:widgets', name: 'Widgets', unit: 'widget' }],
    }
    const result = parseRecipePackage(
      pack(
        [
          {
            ...recipe(),
            inputs: [
              {
                resource: 'custom:widgets',
                amount: 2,
                unit: [{ baseUnitId: 'crate', exponent: 1 }],
              },
            ],
          },
        ],
        { definitions },
      ),
    )
    expect(result.issues).toEqual([])
    expect(
      fixtureValue(fixtureValue(result.package?.registry).entries['custom:widgets']).displayName,
    ).toBe('Widgets')
    expect(
      fixtureValue(
        runModifierPipeline(
          fixtureValue(fixtureValue(result.package).recipes[0]).recipe,
          fixtureValue(result.package).environment,
        ).recipe_inputs[0],
      ).amount,
    ).toBe(12)
    expect(
      fixtureValue(
        parseRecipePackage(
          pack(undefined, {
            definitions: {
              units: [
                { id: 'bad', symbol: 'bad', derived: [{ baseUnitId: 'missing', exponent: 1 }] },
              ],
            },
          }),
        ).issues[0],
      ).code,
    ).toBe('INVALID_UNIT_ENVIRONMENT')
    expect(
      fixtureValue(
        parseRecipePackage(
          pack(undefined, { definitions: { units: [{ id: 'EU', symbol: 'Different' }] } }),
        ).issues[0],
      ).code,
    ).toBe('DEFINITION_CONFLICT')
  })

  it('enforces UTF-8 size, recipe, per-recipe and total port limits before expansion', () => {
    expect(fixtureValue(parseRecipePackage(pack(), { limits: { bytes: 10 } }).issues[0]).code).toBe(
      'LIMIT_EXCEEDED',
    )
    expect(
      fixtureValue(
        parseRecipePackage(pack([recipe(), { ...recipe(), id: 'second' }]), {
          limits: { recipes: 1 },
        }).issues[0],
      ).code,
    ).toBe('LIMIT_EXCEEDED')
    expect(
      fixtureValue(parseRecipePackage(pack(), { limits: { portsPerRecipe: 1 } }).issues[0]).code,
    ).toBe('LIMIT_EXCEEDED')
    expect(
      fixtureValue(parseRecipePackage(pack(), { limits: { totalPorts: 1 } }).issues[0]).code,
    ).toBe('LIMIT_EXCEEDED')
  })

  it('aggregates package checks before attempting environment or individual recipe validation', () => {
    const result = parseRecipePackage(
      pack([recipe(), recipe()], {
        dependencies: [
          { id: 'base', version: '2' },
          { id: 'base', version: '2' },
        ],
        definitions: {
          units: [{ id: 'broken', symbol: '?', derived: [{ baseUnitId: 'missing', exponent: 1 }] }],
        },
      }),
      { dependencies: { base: '1' }, limits: { recipes: 1, portsPerRecipe: 1, totalPorts: 3 } },
    )
    expect(result).toEqual({
      issues: [
        {
          code: 'LIMIT_EXCEEDED',
          path: '/recipes',
          message: 'Package exceeds 1 recipes',
          severity: 'error',
        },
        {
          code: 'MISSING_DEPENDENCY',
          path: '/dependencies/0',
          message: 'Missing dependency base at revision 2',
          severity: 'error',
        },
        {
          code: 'DUPLICATE_DEPENDENCY',
          path: '/dependencies/1/id',
          message: 'Duplicate dependency: base',
          severity: 'error',
        },
        {
          code: 'MISSING_DEPENDENCY',
          path: '/dependencies/1',
          message: 'Missing dependency base at revision 2',
          severity: 'error',
        },
        {
          code: 'LIMIT_EXCEEDED',
          path: '/recipes/0',
          message: 'Recipe exceeds 1 ports',
          severity: 'error',
        },
        {
          code: 'DUPLICATE_RECIPE',
          path: '/recipes/1/id',
          message: 'Duplicate source recipe identity: smelt',
          severity: 'error',
        },
        {
          code: 'LIMIT_EXCEEDED',
          path: '/recipes/1',
          message: 'Recipe exceeds 1 ports',
          severity: 'error',
        },
        {
          code: 'LIMIT_EXCEEDED',
          path: '/recipes',
          message: 'Package exceeds 3 total ports',
          severity: 'error',
        },
      ],
    })
  })

  it('retains all environment diagnostics and blocks recipe expansion on definition errors', () => {
    const result = parseRecipePackage(
      pack([{ ...recipe(), recipeType: { id: 'missing' } }], {
        definitions: {
          units: [{ id: 'EU', symbol: 'changed' }],
          categories: [
            {
              id: 'custom',
              displayName: 'Custom',
              base_unit: 'missing',
              themeColor: 'red',
              preferred_time_base: 'per_cycle',
            },
          ],
          resources: [{ id: 'absent:ore', unit: 'missing' }],
        },
      }),
    )
    expect(result).toEqual({
      issues: [
        {
          code: 'DEFINITION_CONFLICT',
          path: '/definitions/units/0',
          message: 'Definition conflicts with available identity: EU',
          severity: 'error',
        },
        {
          code: 'INVALID_CATEGORY_UNIT',
          path: '/definitions/categories',
          message: 'custom: Unknown or ambiguous unit: missing',
          severity: 'error',
        },
        {
          code: 'UNKNOWN_CATEGORY',
          path: '/definitions/resources/0',
          message: 'Unknown category: absent',
          severity: 'error',
        },
        {
          code: 'INVALID_RESOURCE_UNIT',
          path: '/definitions/resources/0/unit',
          message: 'Unknown or ambiguous unit: missing',
          severity: 'error',
        },
      ],
    })
  })

  it('isolates rejected templates while aggregating errors from both port directions', () => {
    const good = { ...recipe(), id: 'good' }
    const bad = {
      ...recipe(),
      id: 'bad',
      inputs: [
        { resource: 'item:retained', amount: 1 },
        { resource: 'missing:ore', amount: 1 },
      ],
      outputs: [{ resource: 'item:ingot', amount: 1, unit: [{ baseUnitId: 'EU', exponent: 1 }] }],
    }
    const result = parseRecipePackage(pack([bad, good]))
    expect(result.issues).toEqual([
      {
        code: 'UNKNOWN_CATEGORY',
        path: '/recipes/0/inputs/1/resource',
        message: 'Unknown category: missing',
        recipeKey: '["example:recipes","bad"]',
        severity: 'error',
      },
      {
        code: 'INVALID_PORT_UNIT',
        path: '/recipes/0/outputs/0/unit',
        message: 'Incompatible units',
        recipeKey: '["example:recipes","bad"]',
        severity: 'error',
      },
    ])
    expect(result.package?.recipes).toEqual(parseRecipePackage(pack([good])).package?.recipes)
    expect(result.package?.registry.entries['item:retained']).toEqual({ fullId: 'item:retained' })
  })

  it('resolves dependencies, prefixes and package TPS without changing the supplied context', () => {
    const initial = fixtureValue(parseRecipePackage(pack()).package)
    const context: RecipePackageContext = {
      environment: { ...initial.environment, ticksPerSecond: 40 },
      registry: initial.registry,
      dependencies: { base: '1' },
      limits: { definitions: 1 },
    }
    const before = structuredClone(context)
    const text = pack(
      [
        {
          ...recipe(),
          inputs: [
            {
              resource: 'item:ore',
              amount: 2,
              unit: [{ baseUnitId: 'item', prefixId: 'dozen', exponent: 1 }],
              time_base: 'rate_per_tick',
            },
          ],
        },
      ],
      {
        dependencies: [{ id: 'base', version: '1' }],
        definitions: { ticksPerSecond: 60, prefixes: [{ id: 'dozen', symbol: 'doz', scale: 12 }] },
      },
    )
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
    const native = {
      resource: 'energy:power',
      amount: 32,
      unit: [{ baseUnitId: 'W', exponent: 1 }],
    }
    const result = parseRecipePackage(
      pack(
        [
          { ...recipe(), id: 'bad', inputs: [{ ...native, time_base: 'rate_per_sec' }] },
          { ...recipe(), id: 'good', inputs: [native] },
        ],
        { definitions: { resources: [{ id: 'energy:power', unit: 'W' }] } },
      ),
    )
    expect(result.issues).toEqual([
      {
        code: 'INVALID_PORT_UNIT',
        path: '/recipes/0/inputs/0/unit',
        message: 'A native rate unit already declares time; omit time_base',
        recipeKey: '["example:recipes","bad"]',
        severity: 'error',
      },
    ])
    expect(result.package?.recipes.map(entry => entry.id)).toEqual(['good'])
    const parsedPackage = result.package
    assert.isDefined(parsedPackage)
    const entry = parsedPackage.recipes[0]
    assert.isDefined(entry)
    expect(entry.recipe.base_inputs?.[0]).toMatchObject({
      unit: native.unit,
      time_base: 'rate_per_sec',
    })
    expect(
      runModifierPipeline(entry.recipe, parsedPackage.environment).recipe_inputs[0]?.amount,
    ).toBe(32)
  })

  it('counts every definition family and accepts the exact UTF-8 byte boundary', () => {
    const text = pack(undefined, { source: { id: 'example:recipes', name: '配方' } })
    const bytes = new TextEncoder().encode(text).byteLength
    expect(parseRecipePackage(text, { limits: { bytes } }).issues).toEqual([])
    expect(parseRecipePackage(text, { limits: { bytes: bytes - 1 } })).toEqual({
      issues: [
        {
          code: 'LIMIT_EXCEEDED',
          path: '',
          message: `Package exceeds ${bytes - 1} UTF-8 bytes`,
          severity: 'error',
        },
      ],
    })
    expect(
      parseRecipePackage(
        pack(undefined, {
          definitions: {
            units: [{ id: 'widget', symbol: 'w' }],
            prefixes: [{ id: 'dozen', symbol: 'doz', scale: 12 }],
            categories: [
              {
                id: 'custom',
                displayName: 'Widgets',
                base_unit: 'widget',
                themeColor: 'red',
                preferred_time_base: 'per_cycle',
              },
            ],
            resources: [{ id: 'custom:widget' }],
            recipeTypes: [{ id: 'executable' }],
          },
        }),
        { limits: { definitions: 4 } },
      ),
    ).toEqual({
      issues: [
        {
          code: 'LIMIT_EXCEEDED',
          path: '/definitions',
          message: 'Package exceeds 4 definitions',
          severity: 'error',
        },
        {
          code: 'UNSUPPORTED_RECIPE_TYPES',
          path: '/definitions/recipeTypes',
          message: 'Custom executable recipe types are not supported; use a registered recipe type',
          severity: 'error',
        },
      ],
    })
  })
})

it.each(['item:custom', 'item_custom'])(
  'checks package category declarations even if unused: %s',
  id => {
    const result = parseRecipePackage(
      pack([recipe()], {
        definitions: {
          categories: [
            {
              id,
              displayName: 'Retained',
              base_unit: 'g',
              themeColor: 'red',
              preferred_time_base: 'per_cycle',
            },
          ],
        },
      }),
    )
    if (id.includes(':')) {
      expect(result.package).toBeUndefined()
      expect(
        result.issues.some(
          issue => issue.path === '/definitions/categories/0/id' && issue.message.includes(id),
        ),
      ).toBe(true)
    } else {
      expect(result.issues).toEqual([])
      expect(
        fixtureValue(fixtureValue(fixtureValue(result.package).recipes[0]).recipe.inputs[0]).id,
      ).toBe('example:ore')
    }
  },
)
