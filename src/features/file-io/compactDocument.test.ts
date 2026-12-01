import { describe, expect, it } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { createExampleDocument } from './exampleDocuments'
import { readCanvasDocument, validateCanvasDocument } from './canvasDocument'
import {
  CANVAS_DOCUMENT_VERSION,
  decodeCanvasDocument,
  encodeCanvasDocument,
} from './compactDocument'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import { normalizeGraph } from '@/features/canvas/graphDocument'
import {
  instantiateLibraryRecipe,
  parseRecipePackage,
} from '@/features/recipe-library/recipePackage'
import exampleJson from '../../../fixtures/recipes/basic-library.json?raw'
import {
  initialNodes,
  initialEdges,
  initialConfiguration,
  initialEnvironment,
} from '@/features/canvas/canvas.initialState'
import { configureEndpointPorts } from '@/features/calculation/endpointConfiguration'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'
import { captureRecipeTypeUtilityOverrides } from '@/features/modifier/recipeTypeUtilities'
import { runModifierPipeline } from '@/features/modifier/modifier.pipeline'

describe('minimal document reconstruction', () => {
  it.each([undefined, null])('encodes absent group declarations as an empty group list', groups => {
    const document = createExampleDocument('simple')
    const saved = encodeCanvasDocument({ ...document, ui: { ...document.ui, groups } })
    expect(saved.ui.groups).toEqual([])
    expect(readCanvasDocument(saved).document.ui.groups).toEqual([])
  })

  it('preserves splitter identities and branch ratios while rejecting missing or repeated persisted identities', () => {
    const document = createExampleDocument('starter')
    const data = {
      input: { portId: 'feed', category: 'item', id: 'ore', amount: 1 },
      outputs: [
        { portId: 'small', category: 'item', id: 'ore', amount: 1, ratio: 0.25 },
        { portId: 'large', category: 'item', id: 'ore', amount: 1, ratio: 0.75 },
      ],
      capacity: null,
    }
    document.ui = {
      nodes: [{ id: 'split', type: 'splitterNode', position: { x: 0, y: 0 }, data }],
      edges: [],
      groups: [],
    }
    document.domain.recipes = {}
    document.networkConfiguration = { version: 1, ports: {}, machines: {} }
    const saved = encodeCanvasDocument(document)
    expect(saved.ui.nodes).toMatchObject([
      {
        data: {
          input: { portId: 'feed' },
          outputs: [
            { portId: 'small', ratio: 0.25 },
            { portId: 'large', ratio: 0.75 },
          ],
        },
      },
    ])
    expect(encodeCanvasDocument(readCanvasDocument(saved).document)).toEqual(saved)
    const missingIdentity = structuredClone(saved)
    for (const node of missingIdentity.ui.nodes) {
      if (node.type === 'splitterNode') Reflect.deleteProperty(node.data.input, 'portId')
    }
    expect(() => readCanvasDocument(missingIdentity)).toThrow()
    for (const output of data.outputs) output.portId = 'feed'
    expect(() => encodeCanvasDocument(document)).toThrow('Duplicate portId: feed')
  })

  it.each([2, 3, 4, 5, 6, 7, 8, 9, '8', '1', '1.0', '1.0.1', '2.0.0', 'v1.0.0'])(
    'strictly rejects unsupported file version %s',
    version => {
      const current = encodeCanvasDocument(createExampleDocument('starter'))
      expect(() => readCanvasDocument({ ...current, version })).toThrow()
      expect(() => decodeCanvasDocument({ ...current, version })).toThrow()
    },
  )

  it('reconstructs runtime quantity evidence without persisting derived values', () => {
    const document = createExampleDocument('starter')
    for (const recipe of Object.values(document.domain.recipes))
      recipe._computed = runModifierPipeline(recipe, document.environment)
    const saved = encodeCanvasDocument(document)
    expect(JSON.stringify(saved)).not.toContain('quantity_amount')
    const restored = readCanvasDocument(saved).document
    const recipe = fixtureValue(Object.values(restored.domain.recipes)[0])
    expect(
      runModifierPipeline(recipe, restored.environment).final_ports.every(({ port }) =>
        Number.isFinite(port.quantity_amount),
      ),
    ).toBe(true)
  })
  it('retains explicit default utility overrides, zero settings and an empty optional modifier list', () => {
    const document = createExampleDocument('starter')
    const recipe = captureRecipeTypeUtilityOverrides(
      ensureRecipeDataShape({
        recipe_id: 'cooling',
        machine_name: 'Cooling',
        system: 'custom',
        recipe_type_id: 'fluid_networked',
        inputs: [],
        outputs: [{ category: 'item', id: 'product', amount: 1 }],
        duration_seconds: 2,
        metadata: {},
        active_modifiers: [],
        mode: 'limit',
        manual_machines: 0,
        is_implemented: false,
        recipe_type_utility_overrides: {
          'utility-cooling_water': { amount: 0, routing_mode: 'global' },
        },
      }),
    )
    document.domain.recipes = { cooling: recipe }
    document.ui = {
      nodes: [{ id: 'cooling', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
      groups: [],
    }
    document.networkConfiguration = { version: 1, ports: {}, machines: {} }
    const saved = encodeCanvasDocument(document)
    expect(fixtureValue(saved.domain.recipes.cooling).recipe_type_utility_overrides).toEqual({
      'utility-cooling_water': { amount: 0, routing_mode: 'global' },
    })
    expect(fixtureValue(saved.domain.recipes.cooling)).toMatchObject({
      active_modifiers: [],
      manual_machines: 0,
      is_implemented: false,
    })
    const restored = readCanvasDocument(JSON.parse(JSON.stringify(saved))).document
    expect(fixtureValue(restored.domain.recipes.cooling).recipe_type_utility_overrides).toEqual(
      fixtureValue(saved.domain.recipes.cooling).recipe_type_utility_overrides,
    )
    expect(
      fixtureValue(fixtureValue(restored.domain.recipes.cooling)).base_utility_inputs[0],
    ).toMatchObject({
      amount: 0,
      routing_mode: 'global',
    })
    expect(encodeCanvasDocument(restored)).toEqual(saved)
  })

  it('preserves repeated-resource port identities, modifier order and each repeated configuration', () => {
    const document = createExampleDocument('starter')
    const recipe = ensureRecipeDataShape({
      recipe_id: 'repeat',
      machine_name: 'Repeated ports',
      system: 'custom',
      recipe_type_id: 'custom_generic',
      inputs: [
        { portId: 'ore-a', category: 'item', id: 'ore', amount: 1 },
        { portId: 'ore-b', category: 'item', id: 'ore', amount: 2 },
      ],
      outputs: [{ portId: 'product', category: 'item', id: 'product', amount: 3 }],
      duration_seconds: 2,
      metadata: {},
      active_modifiers: [
        { instance_id: 'time-a', definition_id: 'time_multiplier', uiState: { multiplier: 2 } },
        { instance_id: 'time-b', definition_id: 'time_multiplier', uiState: { multiplier: 3 } },
      ],
    })
    document.domain.recipes = { repeat: recipe }
    document.ui = {
      nodes: [{ id: 'repeat', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
      groups: [],
    }
    document.networkConfiguration = { version: 1, ports: {}, machines: {} }
    const saved = encodeCanvasDocument(document)
    const { document: restoredDocument } = readCanvasDocument(JSON.parse(JSON.stringify(saved)))
    const restored = fixtureValue(restoredDocument.domain.recipes.repeat)
    expect(restored.base_inputs.map(port => [port.portId, port.amount])).toEqual([
      ['ore-a', 1],
      ['ore-b', 2],
    ])
    expect(restored.active_modifiers).toEqual(recipe.active_modifiers)
  })

  it('rejects omitted fixed modifiers instead of silently changing type-owned behavior on load', () => {
    const document = createExampleDocument('starter')
    const saved = encodeCanvasDocument(document)
    const gt = fixtureValue(
      Object.values(saved.domain.recipes).find(
        instance =>
          fixtureValue(saved.domain.definitions[instance.definition]).recipe_type_id ===
          'gt_electric',
      ),
    )
    gt.active_modifiers = []
    expect(() => readCanvasDocument(saved)).toThrow('Missing required modifier')
  })
  it('roundtrips a complete current document into stable compact JSON', () => {
    const before = createExampleDocument('starter')
    const saved = encodeCanvasDocument(before)
    const after = readCanvasDocument(JSON.parse(JSON.stringify(saved))).document
    expect(saved.version).toBe(CANVAS_DOCUMENT_VERSION)
    expect(encodeCanvasDocument(after)).toEqual(saved)
    expect(after.ui.edges).toEqual(
      before.ui.edges.map(edge => {
        const { data, ...rest } = edge
        return { ...rest, ...(data && Object.keys(data).length > 0 && { data }) }
      }),
    )
  })

  it('reconstructs the starter line with the same compiled mathematics', () => {
    const base = createExampleDocument('starter')
    const starter = normalizeGraph(initialNodes, initialEdges, {})
    const configuration = starter.nodes.reduce(
      (config, node) => configureEndpointPorts(config, node, initialEnvironment),
      initialConfiguration,
    )
    const before = validateCanvasDocument({
      ...base,
      environment: initialEnvironment,
      networkConfiguration: configuration,
      ui: { nodes: starter.nodes, edges: starter.edges, groups: [] },
      domain: { recipes: starter.recipes },
    }).document
    const after = readCanvasDocument(encodeCanvasDocument(before)).document
    /**
     * Compile the document using its persisted environment and network configuration.
     * @param document - Document before or after a compact round trip.
     * @returns The compiler result used to compare calculation behavior.
     */
    const compile = (document: typeof before) => {
      const graph = normalizeGraph(document.ui.nodes, document.ui.edges, document.domain.recipes)
      return compileNetwork({
        ...graph,
        environment: document.environment,
        configuration: document.networkConfiguration,
        requestId: 'roundtrip',
        documentRevision: 1,
      })
    }
    expect(compile(after).request).toEqual(compile(before).request)
  })

  it('shares definitions while restoring independent material, fixed utility and modifier identities', () => {
    const document = createExampleDocument('starter')
    const parsed = fixtureValue(parseRecipePackage(exampleJson).package)
    const item = fixtureValue(parsed.recipes[1])
    const a = instantiateLibraryRecipe(item, 'a'),
      b = instantiateLibraryRecipe(item, 'b')
    document.ui.nodes = ['a', 'b'].map(id => ({
      id,
      type: 'recipeNode',
      position: { x: 0, y: 0 },
      data: {},
    }))
    document.ui.edges = []
    document.ui.groups = []
    document.networkConfiguration = { version: 1, ports: {}, machines: {} }
    document.domain.recipes = { a, b }
    const saved = encodeCanvasDocument(document)
    expect(Object.keys(saved.domain.definitions)).toHaveLength(1)
    expect(fixtureValue(saved.domain.recipes.a).definition).toBe(
      fixtureValue(saved.domain.recipes.b).definition,
    )
    expect(fixtureValue(Object.values(saved.domain.definitions)[0]).utility_inputs).toEqual([])
    const restored = readCanvasDocument(saved).document.domain.recipes
    for (const id of ['a', 'b']) {
      expect(fixtureValue(fixtureValue(restored[id])).base_inputs.map(port => port.portId)).toEqual(
        fixtureValue(fixtureValue(document.domain.recipes[id])).base_inputs?.map(
          port => port.portId,
        ),
      )
      expect(fixtureValue(restored[id]).base_utility_inputs).toEqual(
        fixtureValue(document.domain.recipes[id]).base_utility_inputs,
      )
      expect(fixtureValue(restored[id]).active_modifiers).toEqual(
        fixtureValue(document.domain.recipes[id]).active_modifiers,
      )
    }
    expect(fixtureValue(fixtureValue(restored.a).base_utility_inputs[0]).portId).not.toBe(
      fixtureValue(fixtureValue(restored.b).base_utility_inputs[0]).portId,
    )
    const malformed = structuredClone(saved)
    fixtureValue(malformed.domain.recipes.a).portIds.inputs = []
    expect(() => readCanvasDocument(malformed)).toThrow('Port identity count mismatch')
    const wrongFixedIdentity = structuredClone(malformed)
    const wrongFixed = fixtureValue(wrongFixedIdentity.domain.recipes.a).portIds
    wrongFixed.fixed = { 'utility-unknown': 'unexpected' }
    expect(() => readCanvasDocument(wrongFixedIdentity)).toThrow('Fixed port identity mismatch: a')

    const definitionId = fixtureValue(malformed.domain.recipes.b).definition
    Reflect.deleteProperty(malformed.domain.definitions, definitionId)
    expect(() => readCanvasDocument(malformed)).toThrow('Missing recipe definition')
  })

  it('retains unused custom declarations, removed built-ins, user labels and layout locks', () => {
    const document = createExampleDocument('starter')
    document.environment = {
      ...document.environment,
      definitions: [
        ...document.environment.definitions,
        { id: 'custom-unused', symbol: 'unused', scale: 1 },
      ],
      prefixes: document.environment.prefixes.filter(prefix => prefix.id !== 'mega'),
    }
    const endpoint = fixtureValue(document.ui.nodes.find(node => node.type === 'sourceNode'))
    endpoint.draggable = false
    endpoint.data.label = 'Mine supply'
    const saved = encodeCanvasDocument(document)
    const restored = readCanvasDocument(saved).document
    expect(restored.environment.definitions).toContainEqual({
      id: 'custom-unused',
      symbol: 'unused',
      scale: 1,
    })
    expect(restored.environment.prefixes.some(prefix => prefix.id === 'mega')).toBe(false)
    expect(restored.ui.nodes.find(node => node.id === endpoint.id)).toMatchObject({
      draggable: false,
      data: { label: 'Mine supply' },
    })
  })
})

it.each(['item:custom', 'item_custom'])(
  'validates full file registry including unused declarations: %s',
  category => {
    const document = createExampleDocument('starter')
    const saved = encodeCanvasDocument(document)
    const declaration = { ...fixtureValue(document.registry.categories.item), id: category }
    saved.registry.categories.push(declaration)
    document.registry.categories[category] = declaration
    const original = structuredClone(saved)
    if (category.includes(':')) {
      expect(() => readCanvasDocument(JSON.parse(JSON.stringify(saved)))).toThrow(/category/)
      expect(() => encodeCanvasDocument(document)).toThrow(/registry.categories/)
    } else {
      expect(readCanvasDocument(saved).document.registry.categories[category]).toEqual(declaration)
      expect(encodeCanvasDocument(document).registry.categories).toContainEqual(declaration)
    }
    expect(saved).toEqual(original)
  },
)

it.each([
  'inputs',
  'outputs',
  'base_inputs',
  'base_outputs',
  'base_utility_inputs',
  'base_utility_outputs',
] as const)('rejects ambiguous %s before encoding or normalizing away source fields', group => {
  const document = createExampleDocument('starter')
  const recipe = fixtureValue(Object.values(document.domain.recipes)[0])
  recipe[group] = [{ portId: 'bad', category: 'item:custom', id: 'ore', amount: 1 }]
  expect(() => encodeCanvasDocument(document)).toThrow(/category/)
  expect(() => runModifierPipeline(recipe, document.environment)).toThrow(/category/)
  expect(fixtureValue(recipe[group][0]).category).toBe('item:custom')
})

it.each(['sourceNode', 'targetNode', 'splitterNode'] as const)(
  'validates %s category fields on JSON read and export while preserving namespace IDs',
  type => {
    const document = createExampleDocument('starter')
    const port = { portId: 'input', category: 'item', id: 'custom:ore', amount: 1 }
    document.domain.recipes = {}
    document.networkConfiguration = { version: 1, ports: {}, machines: {} }
    document.ui = {
      nodes: [
        type === 'splitterNode'
          ? {
              id: 'node',
              type,
              position: { x: 0, y: 0 },
              data: {
                input: port,
                outputs: [{ ...port, portId: 'output', ratio: 1 }],
                capacity: null,
              },
            }
          : type === 'sourceNode'
            ? {
                id: 'node',
                type,
                position: { x: 0, y: 0 },
                data: { ports: [port], mode: 'infinite' },
              }
            : {
                id: 'node',
                type,
                position: { x: 0, y: 0 },
                data: { ports: [port], mode: 'maximize' },
              },
      ],
      edges: [],
      groups: [],
    }
    const saved = encodeCanvasDocument(document)
    expect(
      encodeCanvasDocument(readCanvasDocument(JSON.parse(JSON.stringify(saved))).document),
    ).toEqual(saved)
    const node = fixtureValue(saved.ui.nodes[0])
    if (node.type === 'splitterNode') {
      node.data.input.category = 'item:custom'
      fixtureValue(node.data.outputs[0]).category = 'item:custom'
    } else if (node.type !== 'recipeNode') fixtureValue(node.data.ports[0]).category = 'item:custom'
    expect(() => readCanvasDocument(JSON.parse(JSON.stringify(saved)))).toThrow(/category/)
    port.category = 'item:custom'
    expect(() => encodeCanvasDocument(document)).toThrow(/category/)
  },
)
