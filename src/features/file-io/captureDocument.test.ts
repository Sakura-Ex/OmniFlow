import { fixtureValue } from '../../../fixtures/assertions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSaveBaseline } from '@/common/utils/saveBaseline'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { captureDocument, createDocumentCapture } from './captureDocument'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'

const canvasInitial = useCanvasStore.getState()
const recipeInitial = useRecipeStore.getState()
const settingsInitial = useSettingsStore.getState()
const registryInitial = useGlobalResourceTable.getState()
const displayInitial = useNodeDisplayStore.getState()

beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
})
afterEach(() => {
  vi.restoreAllMocks()
  useCanvasStore.setState(canvasInitial, true)
  useRecipeStore.setState(recipeInitial, true)
  useSettingsStore.setState(settingsInitial, true)
  useGlobalResourceTable.setState(registryInitial, true)
  useNodeDisplayStore.setState(displayInitial, true)
})

it.each(['public', 'memoized'] as const)(
  'encodes the captured recipe owner in a %s snapshot',
  kind => {
    useCanvasStore.getState().addRecipeNode(
      'r',
      {
        recipe_id: 'r',
        machine_name: 'Captured owner',
        system: 'custom',
        recipe_type_id: 'custom_generic',
        duration_seconds: 1,
        inputs: [],
        outputs: [],
        metadata: {},
      },
      { id: 'r', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} },
    )
    const owner = useRecipeStore.getState()
    useRecipeStore.getState().updateRecipe('r', { machine_name: 'Later owner' })
    // A capture owns the references it read; neither the encoder nor dumpAll may reread them.
    vi.spyOn(useRecipeStore, 'getState').mockReturnValueOnce(owner)
    const snapshot = kind === 'public' ? captureDocument() : createDocumentCapture()().document
    expect(fixtureValue(snapshot.domain.recipes.r).machine_name).toBe('Captured owner')
  },
)

it('forces independent snapshots of current inputs even when the cache identity is unchanged', () => {
  useCanvasStore
    .getState()
    .setNodes([{ id: 's', type: 'sourceNode', position: { x: 1, y: 2 }, data: { ports: [] } }])
  const capture = createDocumentCapture()
  const first = capture()
  expect(capture()).toBe(first)
  const forced = capture(true)
  const forcedNode = fixtureValue(forced.document.ui.nodes[0])
  expect(forced).not.toBe(first)
  expect(forced.document).toEqual(first.document)
  expect(forcedNode.position).not.toBe(fixtureValue(first.document.ui.nodes[0]).position)
  expect(forced.key).toBe(first.key)
  forcedNode.position.x = 99
  const publicSnapshot = captureDocument()
  const publicNode = fixtureValue(publicSnapshot.ui.nodes[0])
  expect(publicNode.position.x).toBe(1)
  publicNode.position.x = 88
  const next = capture(true)
  expect(fixtureValue(next.document.ui.nodes[0]).position.x).toBe(1)
  expect(next.key).toBe(first.key)
})

it.each([
  'groups',
  'configuration',
  'recipes',
  'units',
  'categories',
  'overrides',
  'entries',
  'display',
] as const)('refreshes cached captures after a persisted %s owner change', owner => {
  if (owner === 'recipes')
    useCanvasStore.getState().addRecipeNode(
      'r',
      {
        recipe_id: 'r',
        machine_name: 'Recipe',
        system: 'custom',
        recipe_type_id: 'custom_generic',
        duration_seconds: 1,
        inputs: [],
        outputs: [],
        metadata: {},
      },
      { id: 'r', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} },
    )
  const capture = createDocumentCapture()
  const before = capture()
  if (owner === 'groups')
    useCanvasStore.setState({ groups: [{ id: 'g', name: 'Group', nodeIds: [] }] })
  if (owner === 'configuration')
    useCanvasStore.setState({
      networkConfiguration: {
        ...useCanvasStore.getState().networkConfiguration,
        machines: { r: { installed: 2, operatingUpper: null } },
      },
    })
  if (owner === 'recipes')
    useRecipeStore.getState().updateRecipe('r', { machine_name: 'Edited recipe' })
  if (owner === 'units') useSettingsStore.getState().setTps(settingsInitial.tps + 1)
  if (owner === 'categories')
    useGlobalResourceTable.getState().addCategory({
      id: 'capture',
      displayName: 'Capture',
      base_unit: 'capture',
      themeColor: 'blue',
      preferred_time_base: 'rate_per_sec',
    })
  if (owner === 'overrides')
    useGlobalResourceTable.getState().setOverride('item:ore', { unit_override: 'items' })
  if (owner === 'entries')
    useGlobalResourceTable.getState().setEntry('item:ore', { displayName: 'Ore' })
  if (owner === 'display')
    useNodeDisplayStore.setState({
      mode: displayInitial.mode === 'detailed' ? 'compact' : 'detailed',
    })
  const after = capture()
  expect(after).not.toBe(before)
  expect(after.key).not.toBe(before.key)
  expect(after.document).toEqual(captureDocument())
  expect(capture()).toBe(after)
})

it('preserves persisted node and edge options with nested snapshot isolation', () => {
  useCanvasStore.setState({
    nodes: [
      {
        id: 's',
        type: 'sourceNode',
        position: { x: 0, y: 0 },
        data: { ports: [] },
        hidden: true,
        draggable: false,
        style: { opacity: 0.5 },
      },
    ],
    edges: [
      {
        id: 'e',
        source: 's',
        target: 's',
        type: 'default',
        animated: true,
        label: 'Keep',
        style: { opacity: 0.8 },
        data: { portIssue: 'Missing port' },
      },
    ],
  })
  const snapshot = captureDocument()
  expect(snapshot.ui.nodes[0]).toMatchObject({
    hidden: true,
    draggable: false,
    style: { opacity: 0.5 },
  })
  expect(snapshot.ui.edges[0]).toMatchObject({
    type: 'default',
    animated: true,
    label: 'Keep',
    style: { opacity: 0.8 },
    data: { portIssue: 'Missing port' },
  })
  fixtureValue(fixtureValue(snapshot.ui.nodes[0]).style).opacity = 0.1
  fixtureValue(fixtureValue(snapshot.ui.edges[0]).style).opacity = 0.2
  expect(fixtureValue(useCanvasStore.getState().nodes[0]).style?.opacity).toBe(0.5)
  expect(fixtureValue(useCanvasStore.getState().edges[0]).style?.opacity).toBe(0.8)
})

it('saves authoritative recipe data and isolates the snapshot from subsequent store edits', () => {
  useCanvasStore.getState().addRecipeNode(
    'r',
    {
      recipe_id: 'r',
      machine_name: 'Authoritative',
      system: 'custom',
      recipe_type_id: 'custom_generic',
      duration_seconds: 1,
      inputs: [],
      outputs: [],
      metadata: {},
    },
    {
      id: 'r',
      type: 'recipeNode' as const,
      position: { x: 10, y: 20 },
      data: { machine_name: 'Obsolete node copy', utilization: 0.5 },
    },
  )
  const snapshot = captureDocument()
  const recipe = fixtureValue(snapshot.domain.recipes.r)
  const view = fixtureValue(snapshot.ui.nodes[0])
  expect(recipe.machine_name).toBe('Authoritative')
  expect(recipe).not.toHaveProperty('_computed')
  expect(view.data).toEqual({})
  useRecipeStore.getState().updateRecipe('r', { machine_name: 'Edited later' })
  useSettingsStore.getState().setTps(40)
  useCanvasStore
    .getState()
    .setNodes([{ ...fixtureValue(useCanvasStore.getState().nodes[0]), position: { x: 90, y: 80 } }])
  expect(recipe.machine_name).toBe('Authoritative')
  expect(view.position).toEqual({ x: 10, y: 20 })
  expect(snapshot.environment.ticksPerSecond).toBe(settingsInitial.tps)
})

it('keeps selection, measured geometry and solver results out of saved identity', () => {
  const node = {
    id: 's',
    type: 'sourceNode' as const,
    position: { x: 0, y: 0 },
    data: { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 2 }] },
  }
  useCanvasStore.getState().setNodes([node])
  useCanvasStore
    .getState()
    .setEdges([{ id: 'e', source: 's', target: 's', sourceHandle: 'p', targetHandle: 'p' }])
  const baseline = createSaveBaseline(captureDocument())
  const resultProjection = {
    ...node,
    selected: true,
    dragging: true,
    width: 300,
    height: 200,
    positionAbsolute: { x: 0, y: 0 },
    data: {
      ...node.data,
      utilization: 0.8,
      machines_actual: 3,
      port_throughputs: { p: 10 },
      actual_amounts: { p: 10 },
    },
  }
  useCanvasStore.setState({
    nodes: [resultProjection],
    edges: [{ ...fixtureValue(useCanvasStore.getState().edges[0]), selected: true }],
    calculationStatus: 'success',
    documentRevision: 99,
    systemInputs: { ore: 10 },
    isDirty: true,
  })
  expect(baseline.isDirty(captureDocument())).toBe(false)
  const saved = fixtureValue(captureDocument().ui.nodes[0])
  expect('ports' in saved.data && fixtureValue(saved.data.ports[0]).amount).toBe(2)
})

it('tracks document changes in environment, resource dictionary, planning policy and graph position', () => {
  useCanvasStore
    .getState()
    .setNodes([
      { id: 's', type: 'sourceNode' as const, position: { x: 0, y: 0 }, data: { ports: [] } },
    ])
  const baseline = createSaveBaseline(captureDocument())
  useSettingsStore.getState().setTps(settingsInitial.tps + 1)
  expect(baseline.isDirty(captureDocument())).toBe(true)
  baseline.markSaved(captureDocument())
  useGlobalResourceTable.getState().addCategory({
    id: 'capture-custom',
    displayName: 'Custom',
    base_unit: 'capture-unit',
    themeColor: 'blue',
    preferred_time_base: 'rate_per_sec',
  })
  expect(baseline.isDirty(captureDocument())).toBe(true)
  baseline.markSaved(captureDocument())
  useCanvasStore.getState().setNetworkConfiguration({
    ...useCanvasStore.getState().networkConfiguration,
    machines: { s: { installed: 2, operatingUpper: null } },
  })
  expect(baseline.isDirty(captureDocument())).toBe(true)
  baseline.markSaved(captureDocument())
  useCanvasStore
    .getState()
    .setNodes([{ ...fixtureValue(useCanvasStore.getState().nodes[0]), position: { x: 1, y: 0 } }])
  expect(baseline.isDirty(captureDocument())).toBe(true)
})

it.each([
  'add node',
  'remove node',
  'reorder nodes',
  'add edge',
  'remove edge',
  'reorder edges',
  'runtime only',
] as const)('refreshes document capture after %s', change => {
  const nodes = [
    { id: 's', type: 'sourceNode' as const, position: { x: 0, y: 0 }, data: { ports: [] } },
    { id: 't', type: 'targetNode' as const, position: { x: 1, y: 0 }, data: { ports: [] } },
  ]
  const edges = [
    { id: 'a', source: 's', target: 't' },
    { id: 'b', source: 't', target: 's' },
  ]
  useCanvasStore.setState({ nodes, edges })
  const capture = createDocumentCapture(),
    previous = capture()
  if (change === 'add node')
    useCanvasStore.setState({ nodes: [...nodes, { ...fixtureValue(nodes[0]), id: 'extra' }] })
  if (change === 'remove node') useCanvasStore.setState({ nodes: nodes.slice(0, 1) })
  if (change === 'reorder nodes') useCanvasStore.setState({ nodes: [...nodes].reverse() })
  if (change === 'add edge')
    useCanvasStore.setState({ edges: [...edges, { ...fixtureValue(edges[0]), id: 'extra' }] })
  if (change === 'remove edge') useCanvasStore.setState({ edges: edges.slice(0, 1) })
  if (change === 'reorder edges') useCanvasStore.setState({ edges: [...edges].reverse() })
  if (change === 'runtime only')
    useCanvasStore.setState({
      nodes: nodes.map(node => ({
        ...node,
        selected: true,
        data: { ...node.data, actual_amounts: { p: 10 } },
      })),
      edges: edges.map(edge => ({ ...edge, selected: true })),
    })
  const next = capture()
  expect(next === previous).toBe(change === 'runtime only')
  expect(next.key === previous.key).toBe(change === 'runtime only')
})
