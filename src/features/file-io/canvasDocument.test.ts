import { fixtureValue } from '../../../fixtures/assertions'
import { describe, expect, it } from 'vitest'
import baseline from '../../../fixtures/canvas/baseline.json'
import {
  readCanvasDocument,
  validateCanvasDocument,
  encodeCanvasDocument,
  type ParsedCanvasDocument,
} from './canvasDocument'
import { UnitSystem } from '@/common/units/UnitSystem'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { UnitSnapshotSchema } from '@/common/schemas/units.schema'
import { ResourceSchema } from '@/common/schemas/resource.schema'
import { runModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { createExampleDocument } from './exampleDocuments'

/**
 * Decode a fresh copy of the baseline fixture for each test.
 * @returns The validated baseline document.
 */
const document = (): ParsedCanvasDocument => readCanvasDocument(baseline).document

describe('current document validation', () => {
  it('reads only the current compact format and keeps internal inputs unversioned', () => {
    const expanded = document()
    expect(expanded).not.toHaveProperty('version')
    expect(expanded).not.toHaveProperty('pluginApiVersion')
    expect(() => readCanvasDocument(expanded)).toThrow()
    expect(validateCanvasDocument(expanded).warnings).toEqual([])
    expect(readCanvasDocument(encodeCanvasDocument(expanded)).document).toEqual(expanded)
    for (const version of [2, 3, 4, 5, 6, 7, 8, 9, '8', '1.0.1'])
      expect(() => readCanvasDocument({ ...baseline, version })).toThrow()
    expect(() => validateCanvasDocument({ ...expanded, version: 7 })).toThrow()
    expect(() => validateCanvasDocument({ ...expanded, pluginApiVersion: 2 })).toThrow()
  })

  it('requires complete environment, registry, policies and group declarations', () => {
    const expanded = document()
    for (const field of ['environment', 'registry', 'networkConfiguration'] as const)
      expect(() => validateCanvasDocument({ ...expanded, [field]: undefined })).toThrow()
    expect(() =>
      validateCanvasDocument({ ...expanded, ui: { ...expanded.ui, groups: undefined } }),
    ).toThrow()
    expect(() =>
      validateCanvasDocument({
        ...expanded,
        environment: { ...expanded.environment, ticksPerSecond: 0 },
      }),
    ).toThrow()
  })

  it('normalizes optional base port arrays from declared recipe inputs without mutating the source', () => {
    const expanded = createExampleDocument('simple')
    const recipe = fixtureValue(expanded.domain.recipes['node-2'])
    for (const field of [
      'base_inputs',
      'base_outputs',
      'base_utility_inputs',
      'base_utility_outputs',
    ] as const)
      Reflect.deleteProperty(recipe, field)
    const before = structuredClone(expanded)
    const result = validateCanvasDocument(expanded).document
    const normalized = fixtureValue(result.domain.recipes['node-2'])
    expect(normalized.base_inputs).toEqual(recipe.inputs)
    expect(normalized.base_outputs).toEqual(recipe.outputs)
    expect(expanded).toEqual(before)
  })

  it('rejects a recipe view without its authoritative domain record even when view data remains', () => {
    const expanded = document()
    const view = fixtureValue(expanded.ui.nodes.find(node => node.type === 'recipeNode'))
    expect(view.data).toBe(expanded.domain.recipes[view.id])
    Reflect.deleteProperty(expanded.domain.recipes, view.id)
    const before = structuredClone(expanded)
    expect(() => validateCanvasDocument(expanded)).toThrow(`Missing recipe: ${view.id}`)
    expect(expanded).toEqual(before)
  })

  it('requires current recipe-type references and validates fixed-port overrides', () => {
    const expanded = createExampleDocument('starter'),
      recipe = fixtureValue(expanded.domain.recipes['node-1'])
    delete recipe.recipe_type_id
    expect(() => validateCanvasDocument(expanded)).toThrow()
    recipe.recipe_type_id = 'gt_electric'
    Object.assign(recipe, {
      recipe_type_utility_overrides: { 'utility-gt_energy': { category: 'item' } },
    })
    expect(() => validateCanvasDocument(expanded)).toThrow('Fixed recipe type port field')
  })

  it('preserves declared compound units, prefixes and tick conversion through current JSON', () => {
    const expanded = createExampleDocument('simple'),
      recipe = fixtureValue(expanded.domain.recipes['node-2'])
    expanded.environment = {
      ...expanded.environment,
      ticksPerSecond: 40,
      definitions: [
        ...expanded.environment.definitions,
        { id: 'custom', symbol: 'custom', scale: 2, derived: [{ baseUnitId: 'J', exponent: 1 }] },
      ],
    }
    recipe.base_inputs = [
      {
        portId: 'mass',
        category: 'mass',
        id: 'powder',
        amount: 1,
        unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
      },
      {
        portId: 'speed',
        category: 'speed',
        id: 'belt',
        amount: 10,
        unit: [
          { baseUnitId: 'm', exponent: 1 },
          { baseUnitId: 's', exponent: -1 },
        ],
      },
    ]
    recipe.inputs = recipe.base_inputs
    expanded.ui.edges = []
    const restored = readCanvasDocument(
      encodeCanvasDocument(validateCanvasDocument(expanded).document),
    ).document
    const restoredRecipe = fixtureValue(restored.domain.recipes['node-2'])
    expect(restoredRecipe.base_inputs.map(port => port.unit)).toEqual(
      recipe.base_inputs.map(port => port.unit),
    )
    const units = new UnitSystem(restored.environment)
    expect(units.unit('custom').conversionScale(units.unit('J'))).toBe(2)
    expect(
      runModifierPipeline(restoredRecipe, restored.environment).final_ports.every(({ port }) =>
        Number.isFinite(port.quantity_amount),
      ),
    ).toBe(true)
  })

  it.each([
    Number.MIN_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER,
    Number.MIN_SAFE_INTEGER - 1,
    Number.MAX_SAFE_INTEGER + 1,
    0.5,
  ])('checks the safe integer range at the derived unit exponent %s', exponent => {
    const environment = {
      ...DEFAULT_UNIT_SNAPSHOT,
      definitions: [{ id: 'custom', symbol: 'custom', derived: [{ baseUnitId: 'g', exponent }] }],
    }
    const result = UnitSnapshotSchema.safeParse(environment)
    if (Number.isSafeInteger(exponent)) {
      expect(result.data).toEqual(environment)
    } else {
      expect(result.error?.issues.map(issue => issue.path)).toEqual([
        ['definitions', 0, 'derived', 0, 'exponent'],
      ])
    }
  })

  it('reconstructs JSON expressions, prefixes, derived relations and environment', () => {
    const units = new UnitSystem(DEFAULT_UNIT_SNAPSHOT)
    const rawSnapshot: unknown = JSON.parse(JSON.stringify(units.snapshot))
    // JSON omits the undefined derived fields added to atomic definitions by the registry.
    expect(rawSnapshot).toStrictEqual(DEFAULT_UNIT_SNAPSHOT)
    const restored = new UnitSystem(UnitSnapshotSchema.parse(rawSnapshot))
    expect(restored.snapshot).toEqual(units.snapshot)
    expect(restored.ticksToSeconds(20)).toBe(1)
    const quantitySchema = ResourceSchema.pick({ unit: true }).required()
    const cases = [
      {
        expression: units.unit('g').withPrefix('k').expression,
        expectedExpression: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
        normalized: { scale: 1000, dimensions: { g: 1 } },
      },
      {
        expression: units.unit('m').divide(units.unit('s')).expression,
        expectedExpression: [
          { baseUnitId: 'm', exponent: 1 },
          { baseUnitId: 's', exponent: -1 },
        ],
        normalized: { scale: 1, dimensions: { m: 1, s: -1 } },
      },
      {
        expression: units.unit('EU').divide(units.unit('tick')).expression,
        expectedExpression: [
          { baseUnitId: 'EU', exponent: 1 },
          { baseUnitId: 'tick', exponent: -1 },
        ],
        normalized: { scale: 20, dimensions: { EU: 1, s: -1 } },
      },
    ]
    for (const { expression, expectedExpression, normalized } of cases) {
      const rawQuantity: unknown = JSON.parse(JSON.stringify({ value: 1.25, unit: expression }))
      expect(rawQuantity).toStrictEqual({ value: 1.25, unit: expectedExpression })
      const quantity = quantitySchema.parse(rawQuantity)
      const actual = restored.registry.normalize(quantity.unit)
      expect(actual).toEqual(units.registry.normalize(expression))
      expect(actual).toEqual(normalized)
    }
  })

  it('resolves optional current units against the owning registry and rejects undeclared atoms', () => {
    const expanded = document(),
      recipe = fixtureValue(expanded.domain.recipes.r)
    delete fixtureValue(fixtureValue(recipe.base_inputs)[0]).unit
    delete fixtureValue(recipe.inputs[0]).unit
    const restored = fixtureValue(validateCanvasDocument(expanded).document.domain.recipes.r)
    expect(fixtureValue(restored.base_inputs[0]).unit).toEqual([
      { baseUnitId: 'item', exponent: 1 },
    ])
    fixtureValue(expanded.registry.categories.item).base_unit = 'unregistered'
    expect(() => validateCanvasDocument(expanded)).toThrow('Unknown unit')
  })

  it('rejects missing persistent port identities rather than creating them on read', () => {
    const expanded = document()
    const recipe = fixtureValue(expanded.domain.recipes.r)
    delete fixtureValue(fixtureValue(recipe.base_inputs)[0]).portId
    expect(() => validateCanvasDocument(expanded)).toThrow('Missing persisted port identity')
  })

  it('rejects duplicate graph identities, nonfinite amounts and unknown units', () => {
    const expanded = document()
    expanded.ui.nodes.push(structuredClone(fixtureValue(expanded.ui.nodes[0])))
    expect(() => validateCanvasDocument(expanded)).toThrow('Duplicate graph identity')
    expanded.ui.nodes.pop()
    expanded.ui.edges.push(structuredClone(fixtureValue(expanded.ui.edges[0])))
    expect(() => validateCanvasDocument(expanded)).toThrow('Duplicate graph identity')
    expanded.ui.edges.pop()
    const source = fixtureValue(expanded.ui.nodes.find(node => node.type === 'sourceNode'))
    fixtureValue(fixtureValue(source.data.ports)[0]).amount = Infinity
    expect(() => validateCanvasDocument(expanded)).toThrow()
    fixtureValue(fixtureValue(source.data.ports)[0]).amount = 1
    fixtureValue(fixtureValue(source.data.ports)[0]).unit = [{ baseUnitId: 'unknown', exponent: 1 }]
    expect(() => validateCanvasDocument(expanded)).toThrow('Unknown unit')
  })

  it('rejects incompatible endpoint display units while preserving valid rate prefixes', () => {
    const expanded = document(),
      source = fixtureValue(expanded.ui.nodes.find(node => node.type === 'sourceNode'))
    fixtureValue(fixtureValue(source.data.ports)[0]).displayUnit = [
      { baseUnitId: 'item', prefixId: 'k', exponent: 1 },
      { baseUnitId: 's', exponent: -1 },
    ]
    expect(() => validateCanvasDocument(expanded)).not.toThrow()
    fixtureValue(fixtureValue(source.data.ports)[0]).displayUnit = [
      { baseUnitId: 'g', exponent: 1 },
      { baseUnitId: 's', exponent: -1 },
    ]
    expect(() => validateCanvasDocument(expanded)).toThrow('Incompatible')
  })

  it('accepts declared modifier state and rejects non-scalar values at document ingress', () => {
    const expanded = document(),
      recipe = fixtureValue(expanded.domain.recipes.r)
    recipe.active_modifiers = [
      {
        instance_id: 'chance',
        definition_id: 'chance_output',
        uiState: { targetResourceId: 'item:ore', probability: 0.5 },
      },
    ]
    expect(
      fixtureValue(validateCanvasDocument(expanded).document.domain.recipes.r).active_modifiers,
    ).toEqual(recipe.active_modifiers)
    const invalidStates: [Record<string, unknown>, string][] = [
      [{ targetResourceId: {}, probability: 0.5 }, 'targetResourceId'],
      [{ targetResourceId: [], probability: 0.5 }, 'targetResourceId'],
      [{ targetResourceId: true, probability: 0.5 }, 'targetResourceId'],
      [{ targetResourceId: 'item:ore', probability: {} }, 'probability'],
      [{ targetResourceId: 'item:ore', probability: null }, 'probability'],
    ]
    for (const [uiState, key] of invalidStates) {
      fixtureValue(recipe.active_modifiers[0]).uiState = uiState
      expect(() => validateCanvasDocument(expanded)).toThrow(
        new RegExp(`recipe "r".*chance.*chance_output.*${key}`),
      )
    }
    recipe.active_modifiers = [
      { instance_id: 'missing', definition_id: 'unknown_modifier', uiState: {} },
    ]
    expect(() => validateCanvasDocument(expanded)).toThrow('Unknown modifier: unknown_modifier')
    delete recipe.active_modifiers
    expect(() => validateCanvasDocument(expanded)).not.toThrow()
  })

  it('validates toggle modifier state at document ingress', () => {
    const expanded = document(),
      recipe = fixtureValue(expanded.domain.recipes.r)
    recipe.recipe_type_id = 'gt_electric'
    recipe.active_modifiers = [
      {
        instance_id: 'overclock',
        definition_id: 'gt_overclocker',
        uiState: { perfectOverclock: true },
      },
    ]
    expect(() => validateCanvasDocument(expanded)).not.toThrow()
    fixtureValue(recipe.active_modifiers[0]).uiState = { perfectOverclock: 'true' }
    expect(() => validateCanvasDocument(expanded)).toThrow(
      /recipe "r".*overclock.*gt_overclocker.*perfectOverclock/,
    )
  })

  it('preserves explicit network policies and validates exclusive group membership', () => {
    const expanded = document(),
      ids = expanded.ui.nodes.map(node => node.id)
    expanded.networkConfiguration.machines.r = { installed: 2, operatingUpper: 1.2 }
    expanded.ui.groups = [
      { id: 'first', name: 'Area', nodeIds: [fixtureValue(ids[0])] },
      { id: 'second', name: 'Area', nodeIds: [fixtureValue(ids[1])] },
    ]
    const original = structuredClone(expanded)
    expect(
      readCanvasDocument(encodeCanvasDocument(expanded)).document.networkConfiguration,
    ).toEqual(expanded.networkConfiguration)
    expect(validateCanvasDocument(expanded).document.ui.groups).toEqual(expanded.ui.groups)
    expect(expanded).toEqual(original)
    for (const groups of [
      [...expanded.ui.groups, { id: 'third', name: 'Other', nodeIds: [fixtureValue(ids[0])] }],
      [{ id: 'first', name: 'Area', nodeIds: ['missing'] }],
      [expanded.ui.groups[0], { ...expanded.ui.groups[1], id: 'first' }],
    ])
      expect(() =>
        validateCanvasDocument({ ...expanded, ui: { ...expanded.ui, groups } }),
      ).toThrow()
  })
})
