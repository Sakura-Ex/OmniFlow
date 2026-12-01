import { fixtureValue } from '../../../fixtures/assertions'
import fc from 'fast-check'
import { assert, expect, it } from 'vitest'
import type { LPRequest } from '@/common/types/lp'
import { NODE_DISPLAY_MODES } from '@/common/types/nodeDisplay'
import { portKey } from '@/common/utils/portAddress'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import {
  instantiateLibraryRecipe,
  parseRecipePackage,
} from '@/features/recipe-library/recipePackage'
import basicLibrary from '../../../fixtures/recipes/basic-library.json?raw'
import {
  encodeCanvasDocument,
  readCanvasDocument,
  type ParsedCanvasDocument,
} from './canvasDocument'

const groupedFixture = 'documents/grouped-long-names.json'
const libraryFixture = 'documents/library-recipe-modifier.json'
const convertedFixture = 'documents/main-v2-chest-line-converted.json'
const scenarioFixture = 'documents/scenario-applied.json'

// Fixed expectations for the maintained documents. Keep the corpus and this table in sync.
const compilerExpectations = {
  'canvas/baseline.json': {
    fingerprint: 'network-v1:ba3966b2',
    variables: 3,
    equalityRows: 2,
    inequalityRows: 0,
    matrixNonzeros: 4,
    objectiveNonzeros: 2,
    objectiveLayers: 2,
  },
  'canvas/cost-alternatives.json': {
    fingerprint: 'network-v1:d1f9d1ff',
    variables: 4,
    equalityRows: 2,
    inequalityRows: 0,
    matrixNonzeros: 5,
    objectiveNonzeros: 3,
    objectiveLayers: 2,
  },
  'canvas/display-endpoint-capacity.json': {
    diagnostic: 'Endpoint requires explicit source/delivery/spill: ["dense-source","capacity"]',
  },
  'canvas/display-global-ports.json': {
    diagnostic:
      'Endpoint requires explicit source/delivery/spill: ["geometry-source","source-out-global-a"]',
  },
  'canvas/display-stress.json': {
    fingerprint: 'network-v1:b9960df5',
    variables: 69,
    equalityRows: 66,
    inequalityRows: 1,
    matrixNonzeros: 133,
    objectiveNonzeros: 36,
    objectiveLayers: 2,
  },
  'canvas/fractional.json': {
    fingerprint: 'network-v1:1bdb68a3',
    variables: 3,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 4,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'canvas/shortage.json': {
    fingerprint: 'network-v1:5da3331c',
    variables: 3,
    equalityRows: 2,
    inequalityRows: 0,
    matrixNonzeros: 4,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'canvas/splitter-blocked.json': {
    fingerprint: 'network-v1:57a7452d',
    variables: 3,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 5,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'canvas/splitter-capacity.json': {
    fingerprint: 'network-v1:29f65b6c',
    variables: 4,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 6,
    objectiveNonzeros: 2,
    objectiveLayers: 1,
  },
  'canvas/splitter-spill.json': {
    fingerprint: 'network-v1:d4967a1c',
    variables: 4,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 6,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'canvas/splitter-zero.json': {
    fingerprint: 'network-v1:c7c733d',
    variables: 3,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 4,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'canvas/splitter.json': {
    fingerprint: 'network-v1:da9b3bee',
    variables: 4,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 6,
    objectiveNonzeros: 2,
    objectiveLayers: 1,
  },
  'canvas/unconnected-input.json': {
    diagnostic: 'Missing positive flow source: ["r","in"]',
  },
  'canvas/waste.json': {
    fingerprint: 'network-v1:4c000d2f',
    variables: 3,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 5,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  [groupedFixture]: {
    fingerprint: 'network-v1:68ab710d',
    variables: 4,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 6,
    objectiveNonzeros: 3,
    objectiveLayers: 2,
  },
  [libraryFixture]: {
    fingerprint: 'network-v1:68ca877b',
    variables: 4,
    equalityRows: 2,
    inequalityRows: 0,
    matrixNonzeros: 6,
    objectiveNonzeros: 3,
    objectiveLayers: 2,
  },
  [convertedFixture]: {
    fingerprint: 'network-v1:db7e392e',
    variables: 3,
    equalityRows: 2,
    inequalityRows: 0,
    matrixNonzeros: 4,
    objectiveNonzeros: 2,
    objectiveLayers: 2,
  },
  [scenarioFixture]: {
    fingerprint: 'network-v1:7da909ba',
    variables: 3,
    equalityRows: 2,
    inequalityRows: 1,
    matrixNonzeros: 5,
    objectiveNonzeros: 2,
    objectiveLayers: 2,
  },
}

const fixtureDirectory = '../../../fixtures/'
const sources = import.meta.glob<string>(
  ['../../../fixtures/canvas/*.json', '../../../fixtures/documents/*.json'],
  { eager: true, import: 'default', query: '?raw' },
)

/**
 * Parse a named corpus fixture from the imported source files.
 * @param filename - Filename relative to the fixture directory.
 * @returns The parsed JSON before document validation.
 */
const readFixture = (filename: string): unknown => {
  const source = sources[`${fixtureDirectory}${filename}`]
  assert.isDefined(source)
  const input: unknown = JSON.parse(source)
  return input
}

/**
 * Load, serialize, and reload a corpus document while checking the expected export format.
 * @param input - Raw fixture from the corpus.
 * @returns The documents used to compare behavior across the round trip.
 */
const roundTrip = (input: unknown) => {
  const original = readCanvasDocument(input)
  expect(original.warnings).toEqual([])

  const saved = JSON.stringify(encodeCanvasDocument(original.document), null, 2)
  const exported: unknown = JSON.parse(saved)
  expect(exported).toStrictEqual(input)
  const reopened = readCanvasDocument(exported)
  expect(reopened).toStrictEqual(original)
  expect(JSON.stringify(encodeCanvasDocument(reopened.document), null, 2)).toBe(saved)
  return { original: original.document, reopened: reopened.document }
}

/**
 * Compile a fixture with its persisted graph, recipes, and calculation settings.
 * @param document - Document from the fixture corpus.
 * @returns The compiler result for the corpus assertions.
 */
const compile = (document: ParsedCanvasDocument) =>
  compileNetwork({
    nodes: document.ui.nodes,
    edges: document.ui.edges,
    recipes: document.domain.recipes,
    environment: document.environment,
    configuration: document.networkConfiguration,
    requestId: 'document-corpus',
    documentRevision: 0,
  })

/**
 * Count the dimensions and nonzero entries that characterize a compiled fixture.
 * @param props - Compiled model rows, variables, and objectives.
 * @param props.variables - Variables in the compiled model.
 * @param props.equalities - Equality row IDs and sparse matrix entries.
 * @param props.inequalities - Inequality row IDs and sparse matrix entries.
 * @param props.objectives - Ordered objective phases and their entries.
 * @returns Counts used to detect changes in the model's size.
 */
const modelStatistics = ({ variables, equalities, inequalities, objectives }: LPRequest) => ({
  variables: variables.length,
  equalityRows: equalities.row_ids.length,
  inequalityRows: inequalities.row_ids.length,
  matrixNonzeros: equalities.entries.length + inequalities.entries.length,
  objectiveNonzeros: objectives.reduce((count, layer) => count + layer.coefficients.length, 0),
  objectiveLayers: objectives.length,
})

it('covers every maintained document fixture', () => {
  const filenames = Object.keys(sources).map(path => path.slice(fixtureDirectory.length))
  expect(filenames.sort()).toEqual(Object.keys(compilerExpectations).sort())
})

it.each(Object.entries(compilerExpectations))(
  '%s preserves saved inputs and compiler evidence',
  (filename, expected) => {
    const { original, reopened } = roundTrip(readFixture(filename))

    if ('diagnostic' in expected) {
      expect(() => compile(original)).toThrow(new Error(expected.diagnostic))
      expect(() => compile(reopened)).toThrow(new Error(expected.diagnostic))
      return
    }
    const { request, fingerprint } = compile(original)
    expect({ fingerprint, ...modelStatistics(request) }).toStrictEqual(expected)
    expect(request.compiler_fingerprint).toBe(fingerprint)
    expect(compile(reopened).request).toStrictEqual(request)
  },
)

it.each(NODE_DISPLAY_MODES)('preserves the grouped long-name document in %s mode', mode => {
  const { document } = readCanvasDocument(readFixture(groupedFixture))
  expect(document.ui.nodeDisplayMode).toBe('standard')
  const saved = encodeCanvasDocument(document)
  const { reopened } = roundTrip({ ...saved, ui: { ...saved.ui, nodeDisplayMode: mode } })

  expect(reopened).toStrictEqual({ ...document, ui: { ...document.ui, nodeDisplayMode: mode } })
  expect(reopened.ui.groups).toStrictEqual([
    {
      id: 'pretreatment',
      name: '原矿连续进料与多级精密分选联合预处理生产区域',
      nodeIds: ['r', 's'],
    },
    {
      id: 'finishing',
      name: '分阶段热处理与耐腐蚀合金成品板材表面精整工段',
      nodeIds: ['finishing'],
    },
    { id: 'reserve', name: '预留检修区域', nodeIds: [] },
  ])
  expect(
    Object.fromEntries(
      reopened.ui.nodes
        .filter(node => node.type === 'recipeNode')
        .map(node => [node.id, node.data.machine_name]),
    ),
  ).toStrictEqual({
    r: '多金属硫化物原矿连续进料与多级精密分选一体化设备',
    finishing: '高耐蚀合金板材分阶段热处理与表面精整联合生产设备',
  })
  expect(
    Object.fromEntries(
      Object.entries(reopened.registry.entries).map(([id, entry]) => [id, entry.displayName]),
    ),
  ).toStrictEqual({
    'item:ore': '高杂质多金属硫化物原矿及伴生微量矿物混合进料',
    'item:concentrate': '精密分选及连续除杂后的多金属硫化物细粒精矿',
    'item:plate': '分阶段热处理并经表面精整的耐腐蚀合金成品板材',
  })
  expect(compile(reopened).request).toStrictEqual(compile(document).request)
})

it('round-trips generated edits to the grouped document without losing persisted fields', () => {
  const coordinate = fc.integer({ min: -4_000, max: 4_000 }).map(value => value / 4)
  const name = fc.string({ minLength: 1, maxLength: 28, unit: 'grapheme' })

  fc.assert(
    fc.property(
      fc.record({
        mode: fc.constantFrom(...NODE_DISPLAY_MODES),
        x: coordinate,
        y: coordinate,
        groupName: name.map(value => `Group-${value}-end`),
        resourceName: name.map(value => `Ore-${value}-end`),
        capacity: fc.integer({ min: 0, max: 4_000 }).map(value => value / 4),
      }),
      ({ mode, x, y, groupName, resourceName, capacity }) => {
        const { document, warnings } = readCanvasDocument(readFixture(groupedFixture))
        expect(warnings).toEqual([])
        const node = document.ui.nodes.find(node => node.id === 's')
        const group = document.ui.groups.find(group => group.id === 'pretreatment')
        const ore = document.registry.entries['item:ore']
        const source = portKey('s', 's')
        const boundary = document.networkConfiguration.ports[source]?.boundary
        assert.isDefined(node)
        assert.isDefined(group)
        assert.isDefined(ore)
        assert(boundary?.kind === 'source')
        const position = { x, y }
        document.ui.nodeDisplayMode = mode
        node.position = position
        group.name = groupName
        ore.displayName = resourceName
        boundary.capacity = capacity

        const expected = structuredClone(document)
        const persisted = encodeCanvasDocument(document)
        expect(persisted.ui.nodeDisplayMode).toBe(mode)
        expect(persisted.ui.nodes.find(node => node.id === 's')?.position).toStrictEqual(position)
        expect(persisted.ui.groups.find(group => group.id === 'pretreatment')?.name).toBe(groupName)
        expect(persisted.registry.entries['item:ore']?.displayName).toBe(resourceName)
        expect(persisted.networkConfiguration.ports[source]?.boundary).toStrictEqual({
          kind: 'source',
          capacity,
        })
        const saved = JSON.stringify(persisted, null, 2)
        const exported: unknown = JSON.parse(saved)
        const reopened = readCanvasDocument(exported)
        expect(reopened).toStrictEqual({ document: expected, warnings: [] })
        expect(JSON.stringify(encodeCanvasDocument(reopened.document), null, 2)).toBe(saved)
      },
    ),
    { seed: 19_408, numRuns: 120 },
  )
})

it('reopens library recipe instances with a shared definition and a local modifier', () => {
  const { reopened } = roundTrip(readFixture(libraryFixture))
  const { definitions, recipes } = encodeCanvasDocument(reopened).domain
  expect(Object.keys(definitions)).toEqual(['d0'])
  expect(
    Object.fromEntries(Object.entries(recipes).map(([id, recipe]) => [id, recipe.definition])),
  ).toEqual({
    'crusher-standard': 'd0',
    'crusher-slow': 'd0',
  })

  const template = parseRecipePackage(basicLibrary).package?.recipes.find(
    recipe => recipe.id === 'crush-ore',
  )
  assert.isDefined(template)
  for (const id of ['crusher-standard', 'crusher-slow']) {
    const source = instantiateLibraryRecipe(template, id)
    expect(reopened.domain.recipes[id]).toMatchObject({
      recipe_id: source.recipe_id,
      machine_name: source.machine_name,
      system: source.system,
      base_duration_seconds: 2,
      base_inputs: source.base_inputs?.map(({ portId }) => ({ portId })),
      base_outputs: source.base_outputs?.map(({ portId }) => ({ portId })),
    })
  }
  expect(reopened.domain.recipes['crusher-standard']?.active_modifiers).toEqual([])
  expect(reopened.domain.recipes['crusher-slow']?.active_modifiers).toEqual([
    { instance_id: 'slow-cycle', definition_id: 'time_multiplier', uiState: { multiplier: 2 } },
  ])

  const model = compile(reopened)
  expect(model.recipes['crusher-standard']?.duration_seconds).toBe(2)
  expect(model.recipes['crusher-slow']?.duration_seconds).toBe(4)
  /**
   * Extract the directional port coefficients for one fixture node.
   * @param nodeId - ID of the node under test.
   * @returns Coefficients keyed by input or output direction.
   */
  const rates = (nodeId: string) =>
    Object.fromEntries(
      model.ports
        .filter(port => port.nodeId === nodeId)
        .map(port => [port.direction, port.coefficient]),
    )
  expect(rates('crusher-standard')).toEqual({ input: 0.5, output: 1 })
  expect(rates('crusher-slow')).toEqual({ input: 0.25, output: 0.5 })
})

it('reopens a scenario with fixed cooling loads and a qualified state endpoint', () => {
  const { reopened } = roundTrip(readFixture(scenarioFixture))
  const { machines, ports } = reopened.networkConfiguration
  const installed = portKey('r', 'installed-cooling')
  const running = portKey('r', 'running-cooling')
  const state = portKey('reservoir', 'level')
  const stateInput = portKey('r', 'level')
  expect(machines).toEqual({ r: { installed: 3, existing: 1, operatingUpper: 2 } })
  for (const key of [installed, running]) {
    expect(ports[key]).toStrictEqual({
      scopeId: 'document',
      busId: 'cooling-pool',
      semantics: { kind: 'capacity', available: 7 },
    })
  }
  for (const key of [state, stateInput]) {
    expect(ports[key]).toStrictEqual({
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'state', actual: 2, minimum: 1, maximum: 3 },
    })
  }

  const model = compile(reopened)
  const operation = model.request.variables.findIndex(variable => variable.id === 'operation:r')
  expect(model.request.variables[operation]).toEqual({ id: 'operation:r', lower: 0, upper: 2 })
  expect(model.request.inequalities).toEqual({
    row_ids: ['capacity:0'],
    rhs: [1],
    entries: [{ row: 0, col: operation, value: 1 }],
  })
  expect(model.provenance.rows['capacity:0']).toMatchObject({
    kind: 'capacity',
    portKeys: [installed, running],
  })
  expect(model.ports.find(port => port.key === installed)).toMatchObject({
    coefficient: 2,
    constant: 6,
    variable: null,
    unit: [{ baseUnitId: 'L', exponent: 1 }],
  })
  expect(model.nets.find(net => net.semantics === 'state')?.ports).toEqual([stateInput, state])
  expect(model.ports.find(port => port.key === state)).toMatchObject({
    coefficient: 2,
    variable: null,
    unit: [{ baseUnitId: 'L', exponent: 1 }],
  })
  expect(Object.values(model.provenance.rows).flatMap(row => row.portKeys)).not.toContain(state)

  fixtureValue(ports[state]).semantics = { kind: 'state', actual: 4, minimum: 1, maximum: 3 }
  expect(() => compile(reopened)).toThrow(new Error(`Fixed state requirement failed: ${state}`))
})
