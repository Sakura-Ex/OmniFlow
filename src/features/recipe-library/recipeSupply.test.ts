import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import exampleJson from '../../../fixtures/recipes/basic-library.json?raw'
import { fixtureValue } from '../../../fixtures/assertions'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import {
  DEFAULT_RESOURCE_CATEGORIES,
  DEFAULT_OVERRIDES,
} from '@/features/resource-registry/registry.defaults'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { createHistory } from '@/common/utils/history'
import { portKey } from '@/common/utils/portAddress'
import { db } from '@/common/db/omniflowDb'
import { parseRecipePackage } from './recipePackage'
import {
  commitRecipeImport,
  currentLibraryEntries,
  previewRecipeImport,
  readRecipeLibrary,
} from './library'
import {
  applyRecipeInstantiation,
  commitRecipeInstantiation,
  previewRecipeInstantiation,
} from './instantiation'
import { connectRecipeSupply, getRecipeSupplyTarget, previewRecipeSupply } from './recipeSupply'

const address = { nodeId: 'target', portId: 'dust-in' }
const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  settings: useSettingsStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
/**
 * Extract the first candidate from an import preview of the supply fixture.
 * @returns The example library entry used to instantiate a producer.
 */
const entry = () =>
  fixtureValue(
    previewRecipeImport(fixtureValue(parseRecipePackage(exampleJson).package), [], {
      entries: [],
      heads: [],
      issues: [],
      storage: { entryIds: [], sourceKeys: [] },
    }).rows[0],
  ).candidate
beforeEach(async () => {
  await db.recipeLibraryEntries.clear()
  await db.recipeLibraryHeads.clear()
  await db.recipeLibraryImports.clear()
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  useSettingsStore.getState().setEnvironment(structuredClone(DEFAULT_UNIT_SNAPSHOT))
  useGlobalResourceTable.getState().restore(
    structuredClone({
      categories: Object.fromEntries(
        DEFAULT_RESOURCE_CATEGORIES.map(category => [category.id, category]),
      ),
      overrides: DEFAULT_OVERRIDES,
      entries: {},
    }),
  )
  useCanvasStore
    .getState()
    .setNodes([
      { id: 'target', type: 'recipeNode', position: { x: 0, y: 0 }, selected: true, data: {} },
    ])
  useRecipeStore.getState().setRecipe('target', {
    recipe_id: 'target',
    machine_name: 'Consumer',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    duration_seconds: 1,
    metadata: {},
    inputs: [
      {
        portId: 'dust-in',
        category: 'item',
        id: 'example:dust',
        amount: 1,
        unit: [{ baseUnitId: 'item', exponent: 1 }],
      },
    ],
    outputs: [],
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
  useSettingsStore.setState(initial.settings, true)
  useGlobalResourceTable.setState(initial.registry, true)
})

it('previews one detached node and requires an explicit choice among matching output ports', () => {
  const source = entry(),
    output = fixtureValue(source.recipe.base_outputs)[0]
  source.recipe.base_outputs = [
    { ...fixtureValue(output), portId: 'first' },
    { ...fixtureValue(output), portId: 'second', amount: 3 },
  ]
  const before = captureDocument(),
    original = structuredClone(source)
  expect(getRecipeSupplyTarget(address).resourceId).toBe('item:example:dust')
  const preview = previewRecipeSupply(source, address, { x: 100, y: 200 })
  expect(preview.plan.nodes).toHaveLength(1)
  expect(preview.plan.edges).toEqual([])
  expect(preview.outputs).toHaveLength(2)
  expect(fixtureValue(preview.outputs[0]).portId).not.toBe(fixtureValue(preview.outputs[1]).portId)
  expect(() => connectRecipeSupply(preview.plan, address, '')).toThrow('输出端口')
  const connected = connectRecipeSupply(
    preview.plan,
    address,
    fixtureValue(preview.outputs[1]).portId,
  )
  expect(connected.edges).toHaveLength(1)
  expect(connected.edges[0]).toMatchObject({
    source: fixtureValue(preview.plan.nodes[0]).id,
    sourceHandle: fixtureValue(preview.outputs[1]).portId,
    target: 'target',
    targetHandle: 'dust-in',
  })
  expect(preview.plan.edges).toEqual([])
  expect(captureDocument()).toEqual(before)
  expect(source).toEqual(original)
})

it.each([0, 2])(
  'rejects a current supply plan with %i nodes without writing to the canvas',
  count => {
    const source = entry()
    const position = { x: 100, y: 200 }
    const preview = previewRecipeSupply(source, address, position)
    const plan =
      count === 0
        ? { ...preview.plan, nodes: [] }
        : previewRecipeInstantiation([source, source], position)
    expect(plan.nodes).toHaveLength(count)
    const before = captureDocument()
    const canvas = useCanvasStore.getState()
    expect(() =>
      connectRecipeSupply(plan, address, fixtureValue(preview.outputs[0]).portId),
    ).toThrow('一次供应预览只能生成一个配方节点。')
    expect(useCanvasStore.getState()).toBe(canvas)
    expect(captureDocument()).toEqual(before)
  },
)

it.each(['global', 'wire', 'source', 'capacity', 'state', 'zero', 'stopped'] as const)(
  'rejects a target that is %s without changing its boundaries',
  kind => {
    const canvas = useCanvasStore.getState(),
      recipe = structuredClone(fixtureValue(useRecipeStore.getState().recipes.target))
    const input = fixtureValue(recipe.base_inputs)[0]
    if (kind === 'global') fixtureValue(input).routing_mode = 'global'
    if (kind === 'zero') fixtureValue(input).amount = 0
    if (kind === 'stopped') {
      recipe.duration_seconds = 0
      recipe.base_duration_seconds = 0
    }
    useRecipeStore.setState({ recipes: { target: recipe } })
    if (kind === 'wire')
      canvas.setEdges([
        {
          id: 'existing',
          source: 'other',
          sourceHandle: 'out',
          target: 'target',
          targetHandle: 'dust-in',
        },
      ])
    if (kind === 'source' || kind === 'capacity' || kind === 'state')
      canvas.setNetworkConfiguration({
        version: 1,
        machines: {},
        ports: {
          [portKey('target', 'dust-in')]: {
            scopeId: 'document',
            busId: 'default',
            semantics:
              kind === 'capacity'
                ? { kind: 'capacity', available: 3 }
                : kind === 'state'
                  ? { kind: 'state', actual: 1 }
                  : { kind: 'flow' },
            ...(kind === 'source' ? { boundary: { kind: 'source', capacity: null } } : {}),
          },
        },
      })
    const before = captureDocument()
    expect(() => getRecipeSupplyTarget(address)).toThrow()
    expect(() => previewRecipeSupply(entry(), address, { x: 0, y: 0 })).toThrow()
    expect(captureDocument()).toEqual(before)
  },
)

it('supports a positive disconnected delivery input and rejects missing or wrong-direction addresses', () => {
  useCanvasStore.getState().setNodes([
    {
      id: 'delivery',
      type: 'targetNode',
      position: { x: 0, y: 0 },
      data: {
        mode: 'demand',
        ports: [{ portId: 'p', category: 'item', id: 'example:dust', amount: 5 }],
      },
    },
  ])
  const destination = { nodeId: 'delivery', portId: 'p' }
  const preview = previewRecipeSupply(entry(), destination, { x: 0, y: 0 })
  expect(
    fixtureValue(
      connectRecipeSupply(preview.plan, destination, fixtureValue(preview.outputs[0]).portId)
        .edges[0],
    ).target,
  ).toBe('delivery')
  expect(() => getRecipeSupplyTarget({ nodeId: 'missing', portId: 'p' })).toThrow()
  expect(() => getRecipeSupplyTarget({ nodeId: 'delivery', portId: 'missing' })).toThrow()
})

it('uses final modifier-adjusted outputs and excludes global, zero-probability or ineligible sources', () => {
  const source = entry()
  source.recipe.active_modifiers = [
    { instance_id: 'chance', definition_id: 'chance_output', uiState: { probability: 0 } },
  ]
  expect(() => previewRecipeSupply(source, address, { x: 0, y: 0 })).toThrow('正流量')
  fixtureValue(source.recipe.active_modifiers[0]).uiState.probability = 0.5
  expect(previewRecipeSupply(source, address, { x: 0, y: 0 }).outputs).toHaveLength(1)
  fixtureValue(fixtureValue(source.recipe.base_outputs)[0]).routing_mode = 'global'
  expect(() => previewRecipeSupply(source, address, { x: 0, y: 0 })).toThrow('正流量')
  source.recipe.active_modifiers = [{ instance_id: 'bad', definition_id: 'missing', uiState: {} }]
  expect(() => previewRecipeSupply(source, address, { x: 0, y: 0 })).toThrow()
  const gt = fixtureValue(
    previewRecipeImport(fixtureValue(parseRecipePackage(exampleJson).package), [], {
      entries: [],
      heads: [],
      issues: [],
      storage: { entryIds: [], sourceKeys: [] },
    }).rows[1],
  ).candidate
  gt.recipe.recipe_type_parameters = { eu_per_tick: 128 }
  gt.recipe.base_outputs = [
    { ...fixtureValue(fixtureValue(gt.recipe.base_outputs)[0]), id: 'example:dust' },
  ]
  expect(() => previewRecipeSupply(gt, address, { x: 0, y: 0 })).toThrow('不可运行')
})

it('rejects incompatible dimensions/definition conflicts and requires explicit TPS adoption', () => {
  const source = entry()
  fixtureValue(fixtureValue(source.recipe.base_outputs)[0]).unit = [
    { baseUnitId: 'g', exponent: 1 },
  ]
  expect(() => previewRecipeSupply(source, address, { x: 0, y: 0 })).toThrow('单位匹配')
  const conflict = entry()
  conflict.environment = {
    ...conflict.environment,
    definitions: conflict.environment.definitions.map(unit =>
      unit.id === 'item' ? { ...unit, scale: 2 } : unit,
    ),
  }
  expect(() => previewRecipeSupply(conflict, address, { x: 0, y: 0 })).toThrow('定义不同')
  const ticking = entry()
  fixtureValue(fixtureValue(ticking.recipe.base_outputs)[0]).time_base = 'rate_per_tick'
  useSettingsStore.getState().setTps(40)
  expect(() => previewRecipeSupply(ticking, address, { x: 0, y: 0 })).toThrow('20 TPS')
  const adopted = previewRecipeSupply(ticking, address, { x: 0, y: 0 }, true)
  expect(adopted.plan.environment.ticksPerSecond).toBe(40)
  expect(adopted.plan.adoptedTicks).toEqual([{ source: 20, target: 40 }])
})

it('permits explicitly convertible units without changing either declared quantity or unit', () => {
  const target = structuredClone(fixtureValue(useRecipeStore.getState().recipes.target))
  fixtureValue(fixtureValue(target.base_inputs)[0]).unit = [{ baseUnitId: 'g', exponent: 1 }]
  target.inputs = fixtureValue(target.base_inputs)
  useRecipeStore.setState({ recipes: { target } })
  const source = entry()
  fixtureValue(fixtureValue(source.recipe.base_outputs)[0]).unit = [
    { baseUnitId: 'g', prefixId: 'k', exponent: 1 },
  ]
  const before = captureDocument(),
    original = structuredClone(source)
  const preview = previewRecipeSupply(source, address, { x: 0, y: 0 })
  expect(
    connectRecipeSupply(preview.plan, address, fixtureValue(preview.outputs[0]).portId).edges,
  ).toHaveLength(1)
  expect(source).toEqual(original)
  expect(captureDocument()).toEqual(before)
})

it('rejects stale targets, selected outputs or document inputs before creating a wire', () => {
  const preview = previewRecipeSupply(entry(), address, { x: 0, y: 0 })
  const invalid = structuredClone(preview.plan)
  fixtureValue(fixtureValue(fixtureValue(invalid.nodes[0]).data.base_outputs)[0]).amount = 0
  expect(() =>
    connectRecipeSupply(invalid, address, fixtureValue(preview.outputs[0]).portId),
  ).toThrow('正流量')
  const before = captureDocument()
  const connected = connectRecipeSupply(
    preview.plan,
    address,
    fixtureValue(preview.outputs[0]).portId,
  )
  fixtureValue(connected.edges[0]).targetHandle = 'missing'
  expect(() => applyRecipeInstantiation(connected)).toThrow('Missing input port')
  expect(captureDocument()).toEqual(before)
  useCanvasStore.getState().setEdges([
    {
      id: 'now-connected',
      source: 'other',
      sourceHandle: 'out',
      target: 'target',
      targetHandle: 'dust-in',
    },
  ])
  expect(() =>
    connectRecipeSupply(preview.plan, address, fixtureValue(preview.outputs[0]).portId),
  ).toThrow('画布已改变')
})

it('commits one node and one wire atomically, clears old selection, and supports undo/redo and rollback', async () => {
  await commitRecipeImport(
    previewRecipeImport(
      fixtureValue(parseRecipePackage(exampleJson).package),
      [],
      await readRecipeLibrary(),
    ),
    { 'crush-ore': 'accept', 'electric-smelting': 'accept' },
    false,
  )
  const source = fixtureValue(
    currentLibraryEntries(await readRecipeLibrary()).find(entry => entry.recipeId === 'crush-ore'),
  )
  const canvas = useCanvasStore.getState()
  canvas.setNodes([
    ...canvas.nodes,
    {
      id: 'outside-source',
      type: 'sourceNode',
      selected: true,
      position: { x: 0, y: 500 },
      data: { mode: 'limit', ports: [{ portId: 'p', category: 'item', id: 'other', amount: 1 }] },
    },
    {
      id: 'outside-target',
      type: 'targetNode',
      position: { x: 600, y: 500 },
      data: { mode: 'demand', ports: [{ portId: 'p', category: 'item', id: 'other', amount: 1 }] },
    },
  ])
  canvas.setEdges([
    {
      id: 'old',
      source: 'outside-source',
      sourceHandle: 'p',
      target: 'outside-target',
      targetHandle: 'p',
      selected: true,
    },
  ])
  const history = createHistory({
    /**
     * Capture the document before adding a supply recipe.
     * @returns The current document snapshot.
     */
    capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
    /**
     * Restore the document and canvas graph during supply history tests.
     * @param snapshot - Snapshot to restore.
     */
    restore: snapshot => {
      restoreSnapshot(snapshot)
      useCanvasStore.getState().setNodes(snapshot.nodes)
      useCanvasStore.getState().setEdges(snapshot.edges)
    },
  })
  const before = captureDocument(),
    preview = previewRecipeSupply(source, address, { x: 100, y: 100 })
  const plan = connectRecipeSupply(preview.plan, address, fixtureValue(preview.outputs[0]).portId)
  const commit = vi.fn(history.commit)
  await commitRecipeInstantiation(plan, commit)
  expect(commit).toHaveBeenCalledOnce()
  expect(useCanvasStore.getState().nodes).toHaveLength(4)
  expect(useCanvasStore.getState().edges).toHaveLength(2)
  expect(useCanvasStore.getState().edges.find(edge => edge.id === 'old')?.selected).toBe(false)
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before.networkConfiguration)
  const inserted = captureDocument()
  history.undo()
  expect(captureDocument()).toEqual(before)
  history.redo()
  expect(captureDocument()).toEqual(inserted)
  history.undo()
  vi.spyOn(useCanvasStore.getState(), 'setEdges').mockImplementationOnce(() => {
    throw new Error('wire failed')
  })
  expect(() => history.commit(() => applyRecipeInstantiation(plan))).toThrow('wire failed')
  expect(captureDocument()).toEqual(before)
})
