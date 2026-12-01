// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash, webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { URL as FileURL } from 'node:url'
import { TextDecoder, TextEncoder } from 'node:util'
import { mount, button, click, change, eventually, required } from '../helpers/reactDom'
import Harness from '../browser/ValidationHarness'
import * as benchmarks from '../browser/browser-benchmark'
import * as sampler from '../browser/node-geometry-observation'
import baseline from '../../fixtures/canvas/baseline.json'
import stress from '../../fixtures/canvas/display-stress.json'
import { captureDocument } from '../../src/features/file-io/captureDocument'
import * as captureOwner from '../../src/features/file-io/captureDocument'
import { useCanvasStore } from '../../src/features/canvas/canvas.store'
import { useRecipeStore } from '../../src/features/recipe/recipe.store'
import { useSettingsStore } from '../../src/features/settings/settings.store'
import { useGlobalResourceTable } from '../../src/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '../../src/features/settings/nodeDisplay.store'
import { connectionIssue, graphPorts } from '../../src/features/calculation/graphPorts'
import { documentKey } from '../../src/common/utils/saveBaseline'
import {
  encodeCanvasDocument,
  readCanvasDocument,
  type PersistedCanvasDocument,
} from '../../src/features/file-io/canvasDocument'
import {
  checkGeometryInput,
  geometryInputKey,
  geometryBaseline,
  geometryInputSnapshot,
  type GeometryBaseline,
  type GeometryInputSnapshot,
} from '../browser/geometry-input'
import { parseGeometryReport } from '../browser/geometry-report'
import { NODE_DISPLAY_MODES } from '../../src/common/types/nodeDisplay'

// Only the unrelated App view is isolated; loader, history, stores and domain owners are real.
vi.mock('../../src/App', () => ({
  /** Stand in for a component whose DOM is outside this harness test. */
  default: () => null,
}))
const stores = [
  useCanvasStore,
  useRecipeStore,
  useSettingsStore,
  useGlobalResourceTable,
  useNodeDisplayStore,
] as const
const restore = stores.map(store => {
  const state = store.getState()
  return () => store.setState(state as never, true)
})
/** Read the visible input report as serialized JSON. */
const visibleJson = () => required('[data-testid=geometry-input-results]').textContent!
/** Parse the current report as a geometry baseline. */
const raw = () => JSON.parse(visibleJson()) as GeometryBaseline
const originalCapture = captureDocument
/** Locate the control that checks applied input. */
const checkButton = () => button('校验当前已应用输入')
/** Locate the control that checks and downloads the input. */
const downloadButton = () => button('校验并下载当前输入')
/** Read capture metadata alongside the applied baseline. */
const observation = () =>
  raw() as GeometryBaseline & {
    capturedAt?: string
    inputStable?: boolean
    issues?: string[]
    start?: GeometryInputSnapshot
    end?: GeometryInputSnapshot
  }

/** Run the input check and wait for its control to unlock. */
async function inspect() {
  await act(async () => checkButton().click())
  expect(checkButton().disabled).toBe(false)
  return observation()
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('TextDecoder', TextDecoder)
  vi.stubGlobal('TextEncoder', TextEncoder)
})
afterEach(() => {
  vi.restoreAllMocks()
  restore.forEach(action => action())
})
/** Encode a fixture document and load it through the fetch stub. */
async function load(payload: unknown = baseline) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  await loadBytes(bytes)
  return bytes
}

/** Serve the supplied fixture bytes to the harness. */
async function loadBytes(bytes: Uint8Array<ArrayBuffer>) {
  /** Return the selected fixture bytes and record which URL the harness requested. */
  const fetchFixture = vi.fn<(url: URL) => Promise<Pick<Response, 'ok' | 'arrayBuffer'>>>(
    async () => ({
      ok: true,
      /** Return the supplied binary response body. */
      arrayBuffer: async () => bytes.buffer,
    }),
  )
  vi.stubGlobal('fetch', fetchFixture)
  await act(async () => button('Load validation fixture').click())
  await eventually(() => expect(button('Load validation fixture').disabled).toBe(false))
  return fetchFixture
}

it('retains source bytes and fixed applied inputs independently of subsequent edits', async () => {
  mount(createElement(Harness))
  const bytes = await load()
  const fixed = raw()
  expect(fixed.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
  expect(fixed.sourceDocument.ui.nodeDisplayMode).toBeUndefined()
  expect(fixed.sourceSnapshot.registry.entries).toEqual({})
  expect(fixed.appliedDocument.registry.entries).toEqual({ 'item:ore': {}, 'item:plate': {} })
  expect(fixed.sourceAppliedSame).toBe(false)
  expect(fixed.sourceAppliedTopologySame).toBe(true)
  expect(fixed.applicationChanges.find(item => item.field === 'registry')?.source).toEqual(
    fixed.sourceSnapshot.registry,
  )
  for (const mode of ['compact', 'standard', 'detailed'] as const) {
    useNodeDisplayStore.getState().selectMode(mode)
    expect(geometryInputKey(captureDocument())).toBe(fixed.appliedKey)
  }
  useGlobalResourceTable.getState().setEntry('item:ore', { displayName: 'Changed' })
  expect(raw()).toEqual(fixed)
  expect(geometryInputKey(captureDocument())).not.toBe(fixed.appliedKey)
  expect(raw()).not.toHaveProperty('inputStable')
  await load()
  expect(raw().appliedManifest).toEqual(fixed.appliedManifest)
})

it('loads the maintained global-port fixture with every persistent anchor and both wired edges', async () => {
  const name = 'display-global-ports'
  const path = 'fixtures/canvas/display-global-ports.json'
  const bytes = Uint8Array.from(readFileSync(new FileURL(`../../${path}`, import.meta.url)))
  const fixture: unknown = JSON.parse(new TextDecoder().decode(bytes))
  const { document: source, warnings } = readCanvasDocument(fixture)
  expect(warnings).toEqual([])
  expect(encodeCanvasDocument(source)).toEqual(fixture)

  mount(createElement(Harness))
  change(required('select'), name)
  const fetchFixture = await loadBytes(bytes)
  expect(fetchFixture).toHaveBeenCalledTimes(1)
  expect(fetchFixture.mock.calls[0]![0].pathname.endsWith(`/${path}`)).toBe(true)
  expect(required('[role=status]').textContent).toBe(`Loaded ${name} through document validation`)

  const recipe = 'geometry-recipe',
    supplier = 'geometry-source',
    delivery = 'geometry-target'
  const displayName = '同名资源 / Shared resource'
  const entries = { 'item:ore': { displayName } }
  const nodes = [
    { id: recipe, type: 'recipeNode', position: { x: 560, y: 80 } },
    { id: supplier, type: 'sourceNode', position: { x: 0, y: 80 } },
    { id: delivery, type: 'targetNode', position: { x: 1160, y: 80 } },
  ]
  const ports = [
    [recipe, 'recipe-in-global-a', 'input', 'global'],
    [recipe, 'recipe-in-wired', 'input', 'wired'],
    [recipe, 'recipe-in-global-b', 'input', 'global'],
    [recipe, 'recipe-out-global-a', 'output', 'global'],
    [recipe, 'recipe-out-wired', 'output', 'wired'],
    [recipe, 'recipe-out-global-b', 'output', 'global'],
    [supplier, 'source-out-global-a', 'output', 'global'],
    [supplier, 'source-out-wired', 'output', 'wired'],
    [supplier, 'source-out-global-b', 'output', 'global'],
    [delivery, 'target-in-global-a', 'input', 'global'],
    [delivery, 'target-in-wired', 'input', 'wired'],
    [delivery, 'target-in-global-b', 'input', 'global'],
  ].map(([nodeId, portId, direction, routing]) => ({
    nodeId,
    portId,
    direction,
    routing,
    resourceId: 'item:ore',
  }))
  const edges = [
    {
      id: 'geometry-source-to-recipe',
      source: supplier,
      sourceHandle: 'source-out-wired',
      target: recipe,
      targetHandle: 'recipe-in-wired',
    },
    {
      id: 'geometry-recipe-to-target',
      source: recipe,
      sourceHandle: 'recipe-out-wired',
      target: delivery,
      targetHandle: 'target-in-wired',
    },
  ]
  const manifest = { nodes, ports, edges }
  const fixed = raw()
  expect(fixed).toEqual({
    name,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sourceDocument: JSON.parse(JSON.stringify(source)),
    sourceSnapshot: fixture,
    sourceKey: documentKey(fixture),
    sourceManifest: manifest,
    appliedDocument: fixture,
    appliedKey: documentKey(fixture),
    appliedManifest: manifest,
    appliedMode: 'compact',
    sourceAppliedSame: true,
    sourceAppliedTopologySame: true,
    applicationChanges: [],
  })
  expect(fixed.sourceDocument.registry.entries).toEqual({
    'item:ore': { fullId: 'item:ore', displayName },
  })
  expect(fixed.appliedDocument.registry.entries).toEqual(entries)
  expect(useGlobalResourceTable.getState().resolve('item:ore').displayName).toBe(displayName)
  expect(captureDocument()).toEqual(fixture)

  const canvas = useCanvasStore.getState()
  const appliedPorts = graphPorts(
    canvas.nodes,
    useRecipeStore.getState().recipes,
    useSettingsStore.getState().units,
    canvas.networkConfiguration,
  )
  expect(
    appliedPorts.map(({ port, ...identity }) => ({ ...identity, routing: port.routing_mode })),
  ).toEqual(ports)
  expect(canvas.edges).toEqual(edges)
  for (const edge of canvas.edges) expect(connectionIssue(edge, appliedPorts)).toBeNull()
  expect(
    connectionIssue({ ...canvas.edges[0]!, sourceHandle: 'source-out-global-a' }, appliedPorts),
  ).toBe('Global ports cannot have physical edges')
})

it('keeps actual policy loss visible and rejects wrong topology and incomplete inputs', async () => {
  mount(createElement(Harness))
  const input = structuredClone(baseline)
  input.networkConfiguration.machines = { gone: { installed: 1, operatingUpper: null } }
  await load(input)
  const fixed = raw(),
    current = captureDocument()
  expect(fixed.applicationChanges.some(change => change.field === 'networkConfiguration')).toBe(
    true,
  )
  expect(fixed.sourceAppliedSame).toBe(false)
  const changed = structuredClone(current)
  changed.ui.nodes[0]!.position.x++
  expect(() => geometryBaseline(fixed, changed)).toThrow('topology differs')
  for (const corrupt of [
    (d: PersistedCanvasDocument) => {
      d.ui.nodes.push(d.ui.nodes[0]!)
    },
    (d: PersistedCanvasDocument) => {
      d.ui.nodes[0]!.parentNode = 'missing'
    },
    (d: PersistedCanvasDocument) => {
      d.ui.nodes[0]!.parentNode = d.ui.nodes[0]!.id
    },
    (d: PersistedCanvasDocument) => {
      const node = d.ui.nodes.find(node => node.type === 'sourceNode')!
      if (node.type === 'sourceNode') node.data.ports.push({ ...node.data.ports[0]! })
    },
    (d: PersistedCanvasDocument) => {
      d.ui.edges[0]!.sourceHandle = 'missing'
    },
    (d: PersistedCanvasDocument) => {
      d.ui.edges[0]!.data = { portIssue: 'repair needed' }
    },
    (d: PersistedCanvasDocument) => {
      d.ui.nodes[0]!.position.x = NaN
    },
  ]) {
    const bad = structuredClone(current)
    corrupt(bad)
    await load(bad)
    expect(document.body.textContent).toContain('尚未成功加载')
    expect(required('[data-testid=geometry-input-results]').textContent).toBe('')
  }
  change(required('select'), 'display-stress')
  await load(stress)
  const dense = raw().appliedManifest
  expect(new Set(dense.nodes.map(node => node.type)).size).toBe(4)
  expect(dense.nodes).toHaveLength(41)
  const global = structuredClone(current)
  const source = global.ui.nodes.find(node => node.type === 'sourceNode')!
  if (source.type !== 'sourceNode') throw new Error('Expected source')
  source.data.ports[0]!.routing_mode = 'global'
  source.data.ports.push({ ...source.data.ports[0]!, portId: 'same-resource:other' })
  global.ui.edges = global.ui.edges.filter(edge => edge.source !== source.id)
  await load(global)
  expect(
    raw()
      .appliedManifest.ports.filter(port => port.routing === 'global')
      .map(port => port.portId),
  ).toEqual(['s', 'same-resource:other'])
})

it('reports load stages, prevents reentry and distinguishes postcommit capture failure from rollback', async () => {
  mount(createElement(Harness))
  await load()
  let release!: (value: unknown) => void
  /** Hold the response open until the test releases it. */
  const fetch = vi.fn(
    () =>
      new Promise(resolve => {
        release = resolve
      }),
  )
  vi.stubGlobal('fetch', fetch)
  act(() => {
    button('Load validation fixture').click()
    button('Load validation fixture').click()
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(required('[data-testid=geometry-input-results]').textContent).toBe('')
  await act(async () => {
    release({ ok: false, status: 503 })
  })
  expect(document.body.textContent).toContain('Fixture load failed: 503')
  expect(document.body.textContent).toContain('尚未成功加载')
  const before = originalCapture(),
    store = useCanvasStore.getState(),
    setNodes = store.setNodes
  const failedWrite = vi
    .spyOn(store, 'setNodes')
    .mockImplementationOnce(setNodes)
    .mockImplementationOnce(() => {
      throw new Error('graph write failed')
    })
  await load()
  expect(document.body.textContent).toContain('graph write failed')
  expect(originalCapture()).toEqual(before)
  failedWrite.mockRestore()
  vi.spyOn(captureOwner, 'captureDocument').mockImplementationOnce(() => {
    throw new Error('capture unavailable')
  })
  await load()
  expect(document.body.textContent).toContain('文档已应用，但观测基准捕获失败')
  expect(document.body.textContent).toContain('尚未成功加载')
  expect(originalCapture().ui.nodes).toHaveLength(3)
  vi.spyOn(captureOwner, 'captureDocument').mockImplementationOnce(() => {
    const wrong = originalCapture()
    wrong.ui.nodes[0]!.position.x++
    return wrong
  })
  await load()
  expect(document.body.textContent).toContain('文档已应用，但观测基准校验失败')
  expect(document.body.textContent).toContain('尚未成功加载')
  await load({ invalid: true })
  expect(document.body.textContent).toContain('尚未成功加载')
  await load()
  expect(raw().sourceAppliedTopologySame).toBe(true)
})

it('compares two actual captures in every mode and excludes real transient result projection', async () => {
  const capture = vi.spyOn(captureOwner, 'captureDocument')
  mount(createElement(Harness))
  await load()
  const fixed = raw()
  for (const mode of ['compact', 'standard', 'detailed'] as const) {
    useNodeDisplayStore.getState().selectMode(mode)
    capture.mockClear()
    const sample = {
      mode,
      normalizedDocumentKey: fixed.appliedKey,
      inputManifest: fixed.appliedManifest,
    }
    expect(await inspect()).toMatchObject({
      ...fixed,
      capturedAt: expect.any(String),
      inputStable: true,
      issues: [],
      start: sample,
      end: sample,
    })
    expect(capture).toHaveBeenCalledTimes(2)
  }
  expect(document.body.textContent).toContain('当前输入与已应用基准一致')

  const canvas = useCanvasStore.getState()
  canvas.setNodes(
    canvas.nodes.map(node => ({
      ...node,
      selected: true,
      dragging: true,
      width: 700,
      height: 800,
      positionAbsolute: { x: 4, y: 5 },
    })),
  )
  canvas.setEdges(canvas.edges.map(edge => ({ ...edge, selected: true })))
  canvas.setCalculationResult({
    status: 'success',
    node_results: { s: { actual_amounts: { s: 5 } }, r: { operating_equivalent: 2 } },
    system_inputs: { 'item:ore': 5 },
  })
  expect(
    useCanvasStore.getState().nodes.find(node => node.id === 's')?.data.actual_amounts,
  ).toEqual({ s: 5 })
  expect(useCanvasStore.getState().systemInputs).toEqual({ 'item:ore': 5 })
  expect(await inspect()).toMatchObject({ ...fixed, inputStable: true })
})

it('rejects every persisted owner and ordered array change at either sample', async () => {
  mount(createElement(Harness))
  await load()
  const fixed = raw()
  const current = originalCapture()
  const initial = geometryInputSnapshot(current)
  const mutations: Record<string, (document: PersistedCanvasDocument) => unknown> = {
    /** Move a fixture node along the x axis. */
    'node position': d => d.ui.nodes[0]!.position.x++,
    /** Assign a parent to an existing node. */
    'node parent': d => (d.ui.nodes[1]!.parentNode = 'r'),
    /** Change node interaction and appearance options. */
    'node options': d =>
      Object.assign(d.ui.nodes[0]!, { draggable: false, style: { opacity: 0.9 } }),
    /** Reverse the persisted node order. */
    'node order': d => d.ui.nodes.reverse(),
    /** Change an edge label and style. */
    'edge options': d =>
      Object.assign(d.ui.edges[0]!, { label: 'changed', style: { stroke: 'red' } }),
    /** Reverse the persisted edge order. */
    'edge order': d => d.ui.edges.reverse(),
    /** Append a group to the persisted graph. */
    groups: d => d.ui.groups.push({ id: 'g', name: 'Group', nodeIds: ['s'] }),
    /** Increase the first input quantity in the recipe definition. */
    'recipe quantity': d =>
      d.domain.definitions[d.domain.recipes.r!.definition]!.inputs[0]!.amount++,
    /** Append a modifier instance to the recipe. */
    'recipe modifier': d =>
      d.domain.recipes.r!.active_modifiers.push({
        instance_id: 'fast',
        definition_id: 'time_multiplier',
        uiState: { multiplier: 0.8 },
      }),
    /** Set the fixture’s installed machine count. */
    'machine policy': d =>
      (d.networkConfiguration.machines.r = { installed: 2, operatingUpper: null }),
    /** Change the source port’s bus identity. */
    'port policy': d => (d.networkConfiguration.ports['["s","s"]']!.busId = 'changed'),
    /** Increment the environment clock frequency. */
    'environment TPS': d => d.environment.ticksPerSecond++,
    /** Append a unit definition to the fixture. */
    'unit definitions': d => d.environment.definitions.push({ id: 'check-unit', symbol: 'cu' }),
    /** Append a unit prefix to the fixture. */
    'unit prefixes': d =>
      d.environment.prefixes.push({ id: 'check-prefix', symbol: 'cp', scale: 2 }),
    /** Add a resource category to the registry snapshot. */
    'registry categories': d =>
      d.registry.categories.push({
        id: 'check',
        displayName: 'Check',
        base_unit: 'item',
        themeColor: 'blue',
        preferred_time_base: 'rate_per_sec',
      }),
    /** Override the unit of the ore entry. */
    'registry overrides': d => (d.registry.overrides['item:ore'] = { unit_override: 'item' }),
    /** Rename the persisted ore entry. */
    'registry entries': d => (d.registry.entries['item:ore'] = { displayName: 'Changed' }),
  }
  for (const [owner, mutate] of Object.entries(mutations)) {
    const edited = structuredClone(current)
    mutate(edited)
    const changed = geometryInputSnapshot(edited)
    expect(checkGeometryInput(fixed, changed, initial), owner).toEqual({
      inputStable: false,
      issues: ['start: Current input differs from the applied baseline'],
    })
    expect(checkGeometryInput(fixed, initial, changed), owner).toEqual({
      inputStable: false,
      issues: ['end: Current input differs from the applied baseline'],
    })
  }
  const { categories, overrides, entries } = current.registry
  const reordered = geometryInputSnapshot({
    ...current,
    registry: { entries, overrides, categories },
  })
  expect(checkGeometryInput(fixed, initial, reordered)).toEqual({ inputStable: true, issues: [] })
  expect(raw()).toEqual(fixed)
})

it('detects live edits from each persisted store and accepts exact restoration', async () => {
  mount(createElement(Harness))
  await load()
  const fixed = raw()
  const canvas = useCanvasStore.getState()
  const recipes = useRecipeStore.getState()
  const settings = useSettingsStore.getState()
  const registry = useGlobalResourceTable.getState()
  const edits = {
    /** Edit node styling through the live canvas store. */
    nodes: () => canvas.setNodes(canvas.nodes.map(node => ({ ...node, className: 'edited' }))),
    /** Edit an edge label through the live canvas store. */
    edges: () => canvas.setEdges(canvas.edges.map(edge => ({ ...edge, label: 'edited' }))),
    /** Replace live canvas group membership. */
    groups: () => canvas.setGroups([{ id: 'g', name: 'Group', nodeIds: ['s'] }]),
    /** Change the recipe’s operating upper limit. */
    policies: () => canvas.setMachineOperatingUpper('r', 2),
    /** Change the live recipe’s input quantity. */
    recipes: () =>
      recipes.updateRecipe('r', {
        base_inputs: recipes.recipes.r!.base_inputs!.map(port => ({ ...port, amount: 2 })),
      }),
    /** Replace the live unit environment. */
    units: () =>
      settings.setEnvironment({
        ...settings.units,
        ticksPerSecond: 30,
        definitions: [...settings.units.definitions, { id: 'check-unit', symbol: 'cu' }],
        prefixes: [...settings.units.prefixes, { id: 'check-prefix', symbol: 'cp', scale: 2 }],
      }),
    /** Rename the live item category. */
    categories: () => registry.updateCategory('item', { displayName: 'Changed' }),
    /** Set the live ore unit override. */
    overrides: () => registry.setOverride('item:ore', { unit_override: 'item' }),
    /** Rename the live ore registry entry. */
    entries: () => registry.setEntry('item:ore', { displayName: 'Changed' }),
  }
  for (const [owner, edit] of Object.entries(edits)) {
    edit()
    expect(await inspect(), owner).toMatchObject({
      ...fixed,
      inputStable: false,
      issues: [
        'start: Current input differs from the applied baseline',
        'end: Current input differs from the applied baseline',
      ],
    })
    canvas.setNodes(canvas.nodes)
    canvas.setEdges(canvas.edges)
    canvas.setGroups(canvas.groups)
    canvas.setNetworkConfiguration(canvas.networkConfiguration)
    settings.setEnvironment(settings.units)
    recipes.loadAll(recipes.recipes)
    registry.restore({
      categories: registry.categories,
      overrides: registry.overrides,
      entries: registry.entries,
    })
    expect(await inspect()).toMatchObject({ ...fixed, inputStable: true })
  }
})

it('shows staged failures with evidence from this attempt and releases the lock for retry', async () => {
  const capture = vi.spyOn(captureOwner, 'captureDocument')
  mount(createElement(Harness))
  await load()
  const fixed = raw()
  const failures: [string, () => PersistedCanvasDocument][] = [
    [
      'capture: Error: injected failure',
      () => {
        throw new Error('injected failure')
      },
    ],
    [
      'snapshot: Error: read:',
      () => {
        const input = originalCapture()
        input.ui.nodes[0]!.position.x = NaN
        return input
      },
    ],
    [
      'snapshot: Error: manifest:',
      () => {
        const input = originalCapture()
        input.ui.edges[0]!.sourceHandle = 'missing'
        return input
      },
    ],
    [
      'snapshot: Error: Current display mode is missing/invalid',
      () => {
        const input = originalCapture()
        delete input.ui.nodeDisplayMode
        return input
      },
    ],
    [
      'snapshot: Error: Current display mode is missing/invalid',
      () => {
        const input = originalCapture()
        Object.assign(input.ui, { nodeDisplayMode: 'unknown' })
        return input
      },
    ],
  ]
  for (const [issue, fail] of failures) {
    for (const phase of ['start', 'end'] as const) {
      expect(await inspect()).toMatchObject({ inputStable: true })
      capture.mockClear()
      if (phase === 'end') capture.mockImplementationOnce(originalCapture)
      capture.mockImplementationOnce(fail)
      const report = await inspect()
      const valid = phase === 'start' ? 'end' : 'start'
      expect(capture).toHaveBeenCalledTimes(2)
      expect(report).toMatchObject({
        ...fixed,
        inputStable: false,
        issues: [expect.stringContaining(`${phase} ${issue}`)],
        [valid]: { normalizedDocumentKey: fixed.appliedKey, inputManifest: fixed.appliedManifest },
      })
      expect(report).not.toHaveProperty(phase)
      expect(document.body.textContent).toContain(`${phase} ${issue}`)
    }
  }
  const differentMode = useNodeDisplayStore.getState().mode === 'compact' ? 'detailed' : 'compact'
  capture.mockImplementationOnce(originalCapture).mockImplementationOnce(() => {
    useNodeDisplayStore.getState().selectMode(differentMode)
    return originalCapture()
  })
  expect(await inspect()).toMatchObject({
    ...fixed,
    inputStable: false,
    issues: ['Display mode changed during capture'],
    start: { normalizedDocumentKey: fixed.appliedKey },
    end: { mode: differentMode, normalizedDocumentKey: fixed.appliedKey },
  })
  expect(await inspect()).toMatchObject({ ...fixed, inputStable: true })
})

it('shares the harness lock and clears observations when another load starts', async () => {
  const capture = vi.spyOn(captureOwner, 'captureDocument')
  mount(createElement(Harness))
  /** Read the output region before a report is available. */
  const empty = () => required('[data-testid=geometry-input-results]').textContent
  expect(checkButton().disabled).toBe(true)
  expect(document.body.textContent).toContain('请先成功加载验证样例')
  click(checkButton())
  expect(empty()).toBe('')
  await load({ invalid: true })
  expect(checkButton().disabled).toBe(true)
  expect(empty()).toBe('')
  await load()
  const fixed = raw()
  capture.mockClear()
  const displayBenchmark = vi.spyOn(benchmarks, 'benchmarkDisplayModes')
  const browserBenchmark = vi.spyOn(benchmarks, 'benchmarkBrowser')
  const loadButton = button('Load validation fixture')
  capture.mockImplementationOnce(() => {
    checkButton().click()
    loadButton.click()
    button('Run browser benchmark').click()
    button('Benchmark display modes').click()
    return originalCapture()
  })
  expect(await inspect()).toMatchObject({ ...fixed, inputStable: true })
  expect(capture).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(browserBenchmark).not.toHaveBeenCalled()
  expect(displayBenchmark).not.toHaveBeenCalled()

  change(required('select'), 'display-stress')
  expect(observation()).toMatchObject({ ...fixed, inputStable: true })
  change(required('select'), 'baseline')
  await load()
  expect(observation()).toEqual(fixed)
  expect(await inspect()).toMatchObject({ ...fixed, inputStable: true })

  let reject!: (reason: Error) => void
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        }),
    ),
  )
  click(loadButton)
  expect(checkButton().disabled).toBe(true)
  expect(empty()).toBe('')
  await act(async () => reject(new Error('reload failed')))
  expect(document.body.textContent).toContain('reload failed')
  expect(checkButton().disabled).toBe(true)
  expect(empty()).toBe('')
  await load()
  expect(observation()).toEqual(fixed)
})

/** Capture report blobs and object URL lifecycle events. */
function watchReportDownloads(filename = 'geometry-input.json') {
  let next = 0
  /** Assign each downloaded blob a distinct URL so revocation can be checked. */
  const create = vi.fn<(blob: Blob) => string>(() => `blob:geometry-${++next}`)
  const revoke = vi.fn<(url: string) => void>()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create
      static revokeObjectURL = revoke
    },
  )
  const launch = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    expect(this.isConnected).toBe(true)
    expect(this.download).toBe(filename)
    expect(this.href).toBe(`blob:geometry-${next}`)
  })
  return { create, revoke, launch }
}

/** Verify the downloaded JSON matches the visible report. */
async function expectDownloaded(blob: Blob, json = visibleJson()) {
  expect(blob.type).toBe('application/json')
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    /**
     * Resolve the downloaded geometry report as text.
     * @returns {void}
     */
    reader.onload = () => resolve(String(reader.result))
    /**
     * Reject the pending report read with the FileReader error.
     * @returns {void}
     */
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
  expect(text).toBe(json)
}

/** Trigger the input report download and await completion. */
async function downloadReport() {
  await act(async () => downloadButton().click())
  expect(downloadButton().disabled).toBe(false)
  return observation()
}

it('downloads the exact fresh report, including changed inputs and capture failures', async () => {
  const capture = vi.spyOn(captureOwner, 'captureDocument')
  const { create, launch, revoke } = watchReportDownloads()
  mount(createElement(Harness))
  expect(downloadButton().disabled).toBe(true)
  click(downloadButton())
  expect(create).not.toHaveBeenCalled()
  const bytes = await load()
  const fixed = raw()
  capture.mockClear().mockImplementationOnce(() => {
    downloadButton().click()
    checkButton().click()
    button('Load validation fixture').click()
    return originalCapture()
  })
  const snapshot = { normalizedDocumentKey: fixed.appliedKey, inputManifest: fixed.appliedManifest }
  expect(await downloadReport()).toMatchObject({
    ...fixed,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    inputStable: true,
    issues: [],
    start: snapshot,
    end: snapshot,
  })
  expect(capture).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(launch).toHaveBeenCalledOnce()
  expect(document.querySelector('a[download]')).toBeNull()
  await expectDownloaded(create.mock.calls[0]![0])

  useGlobalResourceTable.getState().setEntry('item:ore', { displayName: 'Changed before download' })
  expect(observation().inputStable).toBe(true)
  const currentKey = geometryInputKey(originalCapture())
  expect(currentKey).not.toBe(fixed.appliedKey)
  expect(await downloadReport()).toMatchObject({
    ...fixed,
    inputStable: false,
    issues: [expect.stringContaining('start:'), expect.stringContaining('end:')],
    start: { ...snapshot, normalizedDocumentKey: currentKey },
    end: { ...snapshot, normalizedDocumentKey: currentKey },
  })
  await expectDownloaded(create.mock.calls[1]![0])
  expect(revoke.mock.calls).toEqual([['blob:geometry-1']])

  capture.mockImplementationOnce(() => {
    throw new Error('capture unavailable')
  })
  const failed = await downloadReport()
  expect(failed).toMatchObject({
    ...fixed,
    inputStable: false,
    issues: ['start capture: Error: capture unavailable'],
    end: { ...snapshot, normalizedDocumentKey: currentKey },
  })
  expect(failed).not.toHaveProperty('start')
  await expectDownloaded(create.mock.calls[2]![0])
  expect(await inspect()).toMatchObject({ inputStable: false })
  expect(create).toHaveBeenCalledTimes(3)
  expect(launch).toHaveBeenCalledTimes(3)
  expect(revoke.mock.calls).toEqual([['blob:geometry-1'], ['blob:geometry-2'], ['blob:geometry-3']])
})

it('revokes the current download when a load starts and when the harness unmounts', async () => {
  const { create, revoke } = watchReportDownloads()
  const view = mount(createElement(Harness))
  await load()
  await downloadReport()
  let reject!: (error: Error) => void
  vi.stubGlobal('fetch', () => new Promise((_resolve, fail) => (reject = fail)))
  click(button('Load validation fixture'))
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:geometry-1')
  expect(downloadButton().disabled).toBe(true)
  expect(visibleJson()).toBe('')
  click(downloadButton())
  await act(async () => reject(new Error('reload failed')))
  expect(create).toHaveBeenCalledOnce()
  expect(downloadButton().disabled).toBe(true)

  await load()
  await downloadReport()
  view.unmount()
  expect(revoke.mock.calls).toEqual([['blob:geometry-1'], ['blob:geometry-2']])
})

it.each(['序列化', '创建下载地址', '触发下载'] as const)(
  'shows an independent report error on %s, releases the lock and retries with new captures',
  async phase => {
    const capture = vi.spyOn(captureOwner, 'captureDocument')
    const { create, launch, revoke } = watchReportDownloads()
    mount(createElement(Harness))
    await load()
    const fixed = raw()
    const error = new Error('injected download failure')
    /** Inject the selected error into the download path. */
    const fail = () => {
      throw error
    }
    if (phase === '创建下载地址') create.mockImplementationOnce(fail)
    if (phase === '触发下载') launch.mockImplementationOnce(fail)
    const stringify = JSON.stringify
    const serialize = vi.spyOn(JSON, 'stringify').mockImplementation((value, ...args) => {
      if (phase === '序列化' && value && Object.hasOwn(value, 'capturedAt')) fail()
      return Reflect.apply(stringify, JSON, [value, ...args]) as string
    })
    capture.mockClear()
    await act(async () => downloadButton().click())
    serialize.mockRestore()
    expect(required('[role=alert]').textContent).toContain(`输入报告${phase}失败：${error}`)
    expect(document.body.textContent).toContain('当前输入与已应用基准一致')
    expect(document.querySelector('a[download]')).toBeNull()
    expect(capture).toHaveBeenCalledTimes(2)
    expect(checkButton().disabled).toBe(false)
    expect(downloadButton().disabled).toBe(false)
    if (phase === '序列化') expect(visibleJson()).toBe('')
    else expect(observation()).toMatchObject({ ...fixed, inputStable: true, issues: [] })
    expect(create).toHaveBeenCalledTimes(phase === '序列化' ? 0 : 1)
    expect(launch).toHaveBeenCalledTimes(phase === '触发下载' ? 1 : 0)
    expect(revoke.mock.calls).toEqual(phase === '触发下载' ? [['blob:geometry-1']] : [])

    useGlobalResourceTable.getState().setEntry('item:ore', { displayName: 'Changed before retry' })
    expect(await downloadReport()).toMatchObject({ ...fixed, inputStable: false })
    expect(capture).toHaveBeenCalledTimes(4)
    expect(document.querySelector('[role=alert]')).toBeNull()
    await expectDownloaded(create.mock.calls.at(-1)![0])
  },
)

/** Locate the geometry sampling control. */
const collectGeometry = () => button('采集当前模式几何')
/** Locate the geometry download control. */
const downloadGeometry = () => button('下载几何报告')
/** Read the serialized geometry measurement. */
const geometryJson = () => required('[data-testid=node-geometry-results]').textContent!
/** Parse the visible measurement report. */
const geometryReport = () => JSON.parse(geometryJson())

/** Install a manually advanced animation-frame scheduler. */
function animationFrames() {
  let pending: FrameRequestCallback | undefined
  /** Retain one pending frame callback and return its request number. */
  const request = vi.fn((callback: FrameRequestCallback) => {
    expect(pending).toBeUndefined()
    pending = callback
    return request.mock.calls.length
  })
  /** Clear the pending animation callback before the next simulated tick. */
  const cancel = vi.fn(() => (pending = undefined))
  vi.stubGlobal('requestAnimationFrame', request)
  vi.stubGlobal('cancelAnimationFrame', cancel)
  return {
    request,
    cancel,
    /** Advance the requested number of queued animation frames. */
    async tick(count = 1) {
      await act(async () => {
        for (let i = 0; i < count; i++) {
          const callback = pending
          expect(callback).toBeDefined()
          pending = undefined
          callback!(i * 16)
        }
      })
    },
  }
}

/** Prepare repeatable geometry observations for the applied mode. */
function frameSampler() {
  const { appliedMode, appliedManifest } = raw()
  const frame: ReturnType<typeof sampler.readNodeGeometry> = {
    mode: appliedMode,
    viewport: { x: 4, y: -3, zoom: 0.5 },
    canvasRect: { x: 0, y: 0, width: 900, height: 600 },
    environment: {
      userAgent: 'test-browser',
      language: 'en',
      locale: 'en',
      theme: 'light',
      devicePixelRatio: 2,
      innerWidth: 1000,
      innerHeight: 800,
      visualScale: 1,
    },
    nodes: appliedManifest.nodes.map(({ id, type, position }) => ({
      id,
      type,
      declaredPosition: position,
      position,
      outer: { width: 440, height: 100 },
      frame: { x: 0, y: 0, width: 440, height: 100 },
      anchors: appliedManifest.ports
        .filter(port => port.nodeId === id)
        .map(({ portId, direction, routing }) => ({
          portId,
          direction,
          routing,
          side: direction === 'input' ? 'left' : 'right',
          center: { x: 5, y: 18 },
        })),
    })),
  }
  const read = vi.spyOn(sampler, 'readNodeGeometry').mockReturnValue(frame)
  return { frame, read }
}

/** Populate the file input for one comparison group. */
function selectReports(role: string, files: File[]) {
  const input = required<HTMLInputElement>(`input[name="${role}-files"]`)
  expect(input.type).toBe('file')
  expect(input.multiple).toBe(true)
  act(() => {
    // jsdom exposes File but cannot open the operating-system picker.
    Object.defineProperty(input, 'files', { configurable: true, value: files })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

/** Fill in the capture conditions for a comparison group. */
function declareConditions(role: string, ref: string) {
  for (const [field, value] of Object.entries({
    ref,
    sourceSha256: ref[0]!.repeat(64),
    osScalePercent: '125',
    browserZoomPercent: '100',
  })) {
    change(required(`input[name="${role}-${field}"]`), value)
  }
}

/** Locate the geometry comparison control. */
const compareButton = () => button('比较几何')
/** Locate the comparison download control. */
const compareDownload = () => button('下载比较报告')
/** Read the visible comparison as serialized JSON. */
const compareJson = () => required('[data-testid=geometry-comparison-results]').textContent!

it('compares real selected bytes in both modes and downloads the exact evidence', async () => {
  const { create, revoke, launch } = watchReportDownloads('node-geometry-comparison.json')
  mount(createElement(Harness))
  await load()
  const { tick } = animationFrames()
  frameSampler()
  await act(async () => collectGeometry().click())
  await tick(3)
  const captured = geometryReport()
  /** Build one upload per display mode in reverse order. */
  const makeFiles = (after: boolean, mixed: boolean) =>
    [...NODE_DISPLAY_MODES].reverse().map(mode => {
      const report = structuredClone(captured)
      report.start.mode = report.end.mode = report.frame.mode = mode
      if (after) report.completedAt = '2031-01-01T00:00:00.000Z'
      if (mixed && mode === 'detailed') report.frame.viewport.x++
      // The byte digest covers the original whitespace and BOM as well as the JSON.
      const text = `\uFEFF ${JSON.stringify(report)}\r\n`
      return {
        file: new File([text], 'node-geometry.json'),
        sha: createHash('sha256').update(text).digest('hex'),
      }
    })
  /** Set the declaration and files for one side of the comparison. */
  const choose = (role: string, ref: string, after: boolean, mixed: boolean) => {
    declareConditions(role, ref.repeat(40))
    const entries = makeFiles(after, mixed)
    selectReports(
      role,
      entries.map(({ file }) => file),
    )
    return entries.map(({ file, sha }, index) => ({
      index,
      name: file.name,
      reportFileSha256: sha,
    }))
  }
  const group = choose('same-version', 'a', false, false)
  await act(async () => compareButton().click())
  await eventually(() => expect(document.body.textContent).toContain('几何比较 · PASS'))
  expect(JSON.parse(compareJson())).toMatchObject({
    kind: 'same-version',
    status: 'pass',
    groups: [{ files: group }],
    pairs: [{ expected: { fileIndices: [2] }, actual: { fileIndices: [1] } }, {}, {}],
  })
  launch.mockImplementationOnce(() => {
    throw new Error('download unavailable')
  })
  await act(async () => compareDownload().click())
  expect(required('[role=alert]').textContent).toContain('download unavailable')
  await act(async () => compareDownload().click())
  expect(document.querySelector('[role=alert]')).toBeNull()
  await expectDownloaded(create.mock.calls.at(-1)![0], compareJson())

  change(required('form select'), 'before-after')
  expect(compareDownload().disabled).toBe(true)
  expect(revoke.mock.calls).toEqual([['blob:geometry-1'], ['blob:geometry-2']])
  const before = choose('before', 'a', false, true)
  const after = choose('after', 'b', true, true)
  await act(async () => compareButton().click())
  await eventually(() => expect(document.body.textContent).toContain('几何比较 · INCOMPARABLE'))
  expect(document.body.textContent).toContain('compact/detailed: viewport differs')
  expect(document.body.textContent).toContain('抽取前 compact (#3) → 抽取后 compact (#3) · PASS')
  expect(JSON.parse(compareJson())).toMatchObject({
    kind: 'before-after',
    status: 'incomparable',
    groups: [{ files: before }, { files: after }],
    pairs: [{ status: 'pass' }, { status: 'pass' }, { status: 'pass' }],
  })
  await act(async () => compareDownload().click())
  await expectDownloaded(create.mock.calls.at(-1)![0], compareJson())
  change(required('input[name="after-browserZoomPercent"]'), '90')
  expect(compareDownload().disabled).toBe(true)
  expect(document.querySelector('[data-testid=geometry-comparison-results]')).toBeNull()
})

it('reports read, digest, decoding and capture diagnostics, then retries selected files', async () => {
  mount(createElement(Harness))
  declareConditions('same-version', 'a'.repeat(40))
  const broken = new File(['{'], 'invalid.json')
  const utf8 = new File([new Uint8Array([0xff])], 'encoding.json')
  const failed = new File(
    [JSON.stringify({ status: 'fail', issues: ['Capture unavailable'] })],
    'capture.json',
  )
  const pending = Promise.withResolvers<ArrayBuffer>()
  const read = vi.spyOn(broken, 'arrayBuffer').mockReturnValueOnce(pending.promise)
  const digest = vi
    .spyOn(crypto.subtle, 'digest')
    .mockRejectedValueOnce(new Error('digest unavailable'))
  selectReports('same-version', [broken, utf8, failed])
  await act(async () => compareButton().click())
  expect(document.body.textContent).toContain('正在读取并比较几何报告')
  expect(required<HTMLFieldSetElement>('form > fieldset').disabled).toBe(true)
  for (const label of [
    '比较几何',
    '下载比较报告',
    'Load validation fixture',
    'Run browser benchmark',
  ]) {
    expect(button(label).matches(':disabled')).toBe(true)
  }
  await act(async () => pending.reject(new Error('read unavailable')))
  await eventually(() => expect(document.body.textContent).toContain('几何比较 · INCOMPARABLE'))
  expect(document.body.textContent).toContain('读取文件失败：read unavailable')
  expect(document.body.textContent).toContain('计算文件 SHA-256失败：digest unavailable')
  expect(document.body.textContent).toContain('采集报告：Capture unavailable')
  expect(JSON.parse(compareJson()).groups[0].files).toMatchObject([
    { name: 'invalid.json', reportFileSha256: null },
    { name: 'encoding.json', reportFileSha256: null },
    { name: 'capture.json', diagnostic: { issues: ['Capture unavailable'] } },
  ])
  expect(compareDownload().disabled).toBe(false)

  await act(async () => compareButton().click())
  await eventually(() => expect(document.body.textContent).toContain('解码 UTF-8失败'))
  expect(read).toHaveBeenCalledTimes(2)
  expect(digest).toHaveBeenCalledTimes(5)
  const { files } = JSON.parse(compareJson()).groups[0]
  expect(files.map((file: { reportFileSha256: string }) => file.reportFileSha256)).toEqual([
    createHash('sha256').update('{').digest('hex'),
    createHash('sha256')
      .update(Buffer.from([0xff]))
      .digest('hex'),
    createHash('sha256')
      .update(await failed.text())
      .digest('hex'),
  ])
  selectReports('same-version', [])
  expect(compareDownload().disabled).toBe(true)
  expect(document.body.textContent).not.toContain('Capture unavailable')
})

it('waits for fonts and three consecutive complete stable samples, then downloads the displayed report', async () => {
  const { create, launch, revoke } = watchReportDownloads('node-geometry.json')
  const capture = vi.spyOn(captureOwner, 'captureDocument')
  const view = mount(createElement(Harness))
  expect(downloadGeometry().disabled).toBe(true)
  const bytes = await load()
  const { request, tick } = animationFrames()
  const { frame, read } = frameSampler()
  capture.mockClear()
  const fonts = Promise.withResolvers<void>()
  const fontState = { ready: fonts.promise, status: 'loading' }
  Object.defineProperty(document, 'fonts', { configurable: true, value: fontState })
  try {
    capture.mockImplementationOnce(() => {
      collectGeometry().click()
      button('Load validation fixture').click()
      button('校验当前已应用输入').click()
      return originalCapture()
    })
    await act(async () => collectGeometry().click())
    expect(capture).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledOnce()
    expect(button('Run browser benchmark').disabled).toBe(true)
    expect(request).not.toHaveBeenCalled()
    await act(async () => fonts.resolve())
    await tick()
    expect(read).not.toHaveBeenCalled()
    fontState.status = 'loaded'
    read.mockImplementationOnce(() => {
      throw new Error('unmeasured')
    })
    await tick()
    for (const height of [100, 100.04, 99.96, 100.04, 100]) {
      frame.nodes[0]!.outer.height = height
      await tick()
      expect(geometryJson()).toBe('')
    }
    await tick()
    expect(capture).toHaveBeenCalledTimes(2)
    const input = JSON.parse(JSON.stringify(geometryInputSnapshot(originalCapture())))
    expect(geometryReport()).toMatchObject({
      schemaVersion: 1,
      measurementVersion: 1,
      name: 'baseline',
      sha256: createHash('sha256').update(bytes).digest('hex'),
      status: 'pass',
      issues: [],
      framesObserved: 8,
      firstValidFrame: 3,
      frame,
      start: input,
      end: input,
    })
    expect(document.body.textContent).toContain('几何采集通过')
    expect(parseGeometryReport(geometryReport())).toMatchObject({
      issues: [],
      observation: { frame, documentKey: input.normalizedDocumentKey },
    })
    expect(create).not.toHaveBeenCalled()
    click(downloadGeometry())
    expect(launch).toHaveBeenCalledOnce()
    await expectDownloaded(create.mock.calls[0]![0], geometryJson())
    expect(capture).toHaveBeenCalledTimes(2)
    expect(document.querySelector('a[download]')).toBeNull()
    await load()
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:geometry-1')
    expect(geometryJson()).toBe('')
    await act(async () => collectGeometry().click())
    await tick(3)
    click(downloadGeometry())
    view.unmount()
    expect(revoke.mock.calls).toEqual([['blob:geometry-1'], ['blob:geometry-2']])
  } finally {
    Reflect.deleteProperty(document, 'fonts')
  }
})

it('preserves measured diagnostics for input or viewport changes and bounds retries', async () => {
  const { create } = watchReportDownloads('node-geometry.json')
  mount(createElement(Harness))
  await load()
  const { tick, cancel, request } = animationFrames()
  const { frame, read } = frameSampler()
  await act(async () => collectGeometry().click())
  await tick(2)
  useNodeDisplayStore.getState().selectMode(frame.mode === 'compact' ? 'detailed' : 'compact')
  useGlobalResourceTable.getState().setEntry('item:ore', { displayName: 'Changed while sampling' })
  await tick()
  expect(geometryReport()).toMatchObject({
    status: 'fail',
    frame,
    framesObserved: 3,
    issues: [
      'Display mode changed during capture',
      'end: Current input differs from the applied baseline',
    ],
  })
  expect(document.body.textContent).toContain('几何采集失败')
  click(downloadGeometry())
  await expectDownloaded(create.mock.calls[0]![0], geometryJson())
  await act(async () => collectGeometry().click())
  expect(geometryReport()).toMatchObject({ status: 'fail', framesObserved: 0 })
  expect(request).toHaveBeenCalledTimes(3)

  await load()
  await act(async () => collectGeometry().click())
  await tick()
  read.mockReturnValueOnce({ ...frame, viewport: { ...frame.viewport, x: 5 } })
  await tick()
  expect(geometryReport()).toMatchObject({
    status: 'fail',
    frame,
    framesObserved: 2,
    firstValidFrame: 1,
    issues: [expect.stringContaining('Viewport')],
  })
  await act(async () => collectGeometry().click())
  await tick()
  read.mockImplementationOnce(() => {
    throw new sampler.GeometryModeMismatch('wrong sampled mode')
  })
  await tick()
  expect(geometryReport()).toMatchObject({ status: 'fail', issues: ['Error: wrong sampled mode'] })
  await act(async () => collectGeometry().click())
  read.mockImplementation(() => {
    throw new Error('Node r: unmeasured')
  })
  await tick(120)
  expect(geometryReport()).toMatchObject({
    status: 'fail',
    framesObserved: 120,
    issues: ['No stable geometry: Error: Node r: unmeasured'],
  })
  expect(geometryReport()).not.toHaveProperty('frame')

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    read.mockReturnValue(frame)
    await act(async () => collectGeometry().click())
    await tick(2)
    read.mockImplementationOnce(() => {
      now.mockReturnValue(5001)
      return frame
    })
    await tick()
    expect(geometryReport().issues).toEqual(['Geometry measurement exceeded five seconds'])
    now.mockRestore()
    await act(async () => collectGeometry().click())
    await act(async () => vi.advanceTimersByTime(5000))
    expect(cancel).toHaveBeenCalledOnce()
    expect(geometryReport()).toMatchObject({ status: 'fail', framesObserved: 0 })
    await act(async () => collectGeometry().click())
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    expect(cancel).toHaveBeenCalledTimes(2)
    expect(geometryReport()).toMatchObject({
      status: 'fail',
      framesObserved: 0,
      issues: ['Keep the browser tab visible'],
    })
  } finally {
    vi.useRealTimers()
  }
})
