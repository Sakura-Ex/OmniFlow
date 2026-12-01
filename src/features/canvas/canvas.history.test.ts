import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { createHistory } from '@/common/utils/history'
import { beforeEach, expect, it, vi } from 'vitest'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { emptyNetworkConfiguration } from '@/common/schemas/network.schema'
import {
  captureDocumentSnapshot,
  restoreSnapshot,
  captureNodes,
  restoreRecipes,
} from './hooks/useUndoRedo'
import { useCanvasStore } from './canvas.store'

/**
 * Read authoritative input ports from the current recipe store.
 * @param id - Recipe identity in the test.
 * @returns The current base input ports.
 */
function readBaseInputs(id: string) {
  const recipe = useRecipeStore.getState().recipes[id]
  if (!recipe?.base_inputs) throw new Error('Expected base inputs for recipe ' + id)
  return recipe.base_inputs
}

beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
})

it('captures pre-edit authoritative ports and restores their identities for undo and redo', () => {
  useRecipeStore.getState().setRecipe('r', {
    recipe_id: 'r',
    machine_name: 'Machine',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 1,
    inputs: [
      { category: 'fluid', id: 'water', amount: 2, portId: 'process' },
      { category: 'fluid', id: 'water', amount: 3, portId: 'cooling' },
    ],
    outputs: [],
    metadata: {},
  })
  const nodes: Node[] = [
    {
      id: 'r',
      type: 'recipeNode' as const,
      position: { x: 0, y: 0 },
      data: { label: 'Display only' },
    },
  ]
  const input = {
    nodes,
    edges: [{ id: 'e', source: 'r', target: 'r', data: { label: 'Candidate' }, selected: true }],
    groups: [{ id: 'g', name: 'Candidate group', nodeIds: ['r'] }],
    networkConfiguration: {
      ...emptyNetworkConfiguration(),
      machines: { r: { installed: 3, operatingUpper: null } },
    },
  }
  const before = captureDocumentSnapshot(input)
  // The candidate's organization and limits differ from the empty live Canvas.
  expect(before.groups).toEqual(input.groups)
  expect(before.networkConfiguration).toEqual(input.networkConfiguration)
  fixtureValue(input.groups[0]).nodeIds.push('later')
  input.networkConfiguration.machines.r.installed = 8
  fixtureValue(input.edges[0]).data.label = 'Changed'
  fixtureValue(nodes[0]).position.x = 99
  expect(before.groups[0]?.nodeIds).toEqual(['r'])
  expect(before.networkConfiguration.machines.r?.installed).toBe(3)
  expect(before.edges[0]?.data).toEqual({ label: 'Candidate' })
  expect(before.edges[0]).not.toHaveProperty('selected')
  expect(before.nodes[0]?.position.x).toBe(0)
  useRecipeStore.getState().updateRecipe('r', {
    base_inputs: [fixtureValue(readBaseInputs('r')[1])],
  })
  const after = captureNodes(nodes)
  restoreRecipes(before.nodes)
  expect(readBaseInputs('r').map(port => port.portId)).toEqual(['process', 'cooling'])
  restoreRecipes(after)
  expect(readBaseInputs('r').map(port => port.portId)).toEqual(['cooling'])
  expect(fixtureValue(before.nodes[0]).data).not.toHaveProperty('_computed')
})

it('loads database graph identities using authoritative recipes and replaces the previous document', () => {
  const recipe = {
    recipe_id: 'r',
    machine_name: 'Machine',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 1,
    inputs: [{ portId: 'ore-in', category: 'item', id: 'ore', amount: 1 }],
    outputs: [],
    metadata: {},
  }
  useRecipeStore.getState().setRecipe('previous', recipe)
  useCanvasStore.getState().loadFromDB(
    'canvas',
    'project',
    [
      {
        id: 'r',
        type: 'recipeNode' as const,
        position: { x: 0, y: 0 },
        data: { label: 'Display only' },
      },
      {
        id: 's',
        type: 'sourceNode' as const,
        position: { x: 0, y: 0 },
        data: { ports: [{ portId: 'ore-out', category: 'item', id: 'ore', amount: 2 }] },
      },
    ],
    [{ id: 'e', source: 's', target: 'r', sourceHandle: 'ore-out', targetHandle: 'ore-in' }],
    { x: 0, y: 0, zoom: 1 },
    { r: recipe },
  )
  const graph = useCanvasStore.getState()
  expect(Object.keys(useRecipeStore.getState().recipes)).toEqual(['r'])
  expect(fixtureValue(graph.edges[0]).sourceHandle).toBe(
    fixtureValue(endpointNode(graph.nodes[1]).data.ports[0]).portId,
  )
  expect(fixtureValue(graph.edges[0]).targetHandle).toBe(
    fixtureValue(readBaseInputs('r')[0]).portId,
  )
  expect(graph.isDirty).toBe(false)
})

it('undoes and redoes TPS, registry units and installed quantities through the real document history', () => {
  const canvas = useCanvasStore.getState()
  const original = captureDocumentSnapshot(canvas)
  /**
   * Restore the captured owners and republish the fixture graph.
   * @param snapshot - Saved document state to restore.
   */
  const restore = (snapshot: ReturnType<typeof captureDocumentSnapshot>) => {
    restoreSnapshot(snapshot)
    useCanvasStore.getState().setNodes(snapshot.nodes)
    useCanvasStore.getState().setEdges(snapshot.edges)
  }
  try {
    canvas.resetCanvas()
    useRecipeStore.setState({ recipes: {} })
    canvas.addRecipeNode(
      'machine',
      {
        recipe_id: 'machine',
        machine_name: 'Machine',
        system: 'custom',
        recipe_type_id: 'custom_generic',
        recipe_type_parameters: {},
        duration_seconds: 1,
        inputs: [],
        outputs: [],
        metadata: {},
      },
      { id: 'machine', type: 'recipeNode' as const, position: { x: 0, y: 0 }, data: {} },
    )
    const initial = captureDocumentSnapshot(useCanvasStore.getState())
    const history = createHistory({
      /**
       * Capture the current editable document for history.
       * @returns The current editable document snapshot.
       */
      capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
      restore,
    })
    const newTps = initial.environment.ticksPerSecond === 40 ? 60 : 40
    history.commit(() => useSettingsStore.getState().setTps(newTps))
    history.commit(() =>
      useGlobalResourceTable.getState().addCategory({
        id: 'history-custom',
        displayName: 'History custom',
        base_unit: 'history-widget',
        themeColor: 'blue',
        preferred_time_base: 'rate_per_tick',
      }),
    )
    history.commit(() =>
      useCanvasStore.getState().setNetworkConfiguration({
        ...useCanvasStore.getState().networkConfiguration,
        machines: { machine: { installed: 3, operatingUpper: 1.2 } },
      }),
    )
    history.undo()
    expect(useCanvasStore.getState().networkConfiguration.machines).toEqual(
      initial.networkConfiguration.machines,
    )
    expect(useSettingsStore.getState().tps).toBe(newTps)
    expect(useGlobalResourceTable.getState().categories['history-custom']).toBeDefined()
    history.undo()
    expect(useGlobalResourceTable.getState().categories).toEqual(initial.registry.categories)
    expect(
      useSettingsStore
        .getState()
        .units.definitions.some(definition => definition.symbol === 'history-widget'),
    ).toBe(false)
    expect(useSettingsStore.getState().tps).toBe(newTps)
    history.undo()
    expect(useSettingsStore.getState().units).toEqual(initial.environment)
    expect(history.canUndo()).toBe(false)
    history.redo()
    history.redo()
    history.redo()
    expect(useSettingsStore.getState().tps).toBe(newTps)
    expect(
      useSettingsStore
        .getState()
        .units.definitions.some(definition => definition.symbol === 'history-widget'),
    ).toBe(true)
    expect(
      fixtureValue(useGlobalResourceTable.getState().categories['history-custom']).base_unit,
    ).toBe('history-widget')
    expect(useCanvasStore.getState().networkConfiguration.machines.machine).toEqual({
      installed: 3,
      operatingUpper: 1.2,
    })
    expect(fixtureValue(useRecipeStore.getState().recipes.machine).machine_name).toBe('Machine')
    expect(useCanvasStore.getState().calculationStatus).toBe('stale')
    expect(history.canRedo()).toBe(false)
  } finally {
    restore(original)
  }
})

it('restores display mode through presentation-only undo, redo and rollback without changing preference or calculation', () => {
  const originalCanvas = useCanvasStore.getState(),
    originalMode = useNodeDisplayStore.getState().mode
  const storage = {
    /**
     * Return the stored compact display preference.
     * @returns Fixture's saved display mode.
     */
    getItem: vi.fn(() => 'compact'),
    setItem: vi.fn(),
  }
  vi.stubGlobal('localStorage', storage)
  try {
    useCanvasStore.setState({ nodes: [], edges: [], calculationStatus: 'success' })
    useNodeDisplayStore.getState().restoreMode('compact')
    /**
     * Capture the current editable document for history.
     * @returns The current document, including its node display mode.
     */
    const capture = () => captureDocumentSnapshot(useCanvasStore.getState())
    const history = createHistory({ capture, restore: restoreSnapshot })
    const initial = capture()
    history.commit(() => useNodeDisplayStore.getState().restoreMode('detailed'))
    expect(history.canUndo()).toBe(true)
    expect(initial.nodeDisplayMode).toBe('compact')
    history.undo()
    expect(useNodeDisplayStore.getState().mode).toBe('compact')
    expect(useCanvasStore.getState().calculationStatus).toBe('success')
    history.redo()
    expect(useNodeDisplayStore.getState().mode).toBe('detailed')
    expect(useCanvasStore.getState().calculationStatus).toBe('success')
    const revision = history.getRevision()
    expect(() =>
      history.commit(() => {
        useNodeDisplayStore.getState().restoreMode('standard')
        throw new Error('application failed')
      }),
    ).toThrow('application failed')
    expect(useNodeDisplayStore.getState().mode).toBe('detailed')
    expect(history.getRevision()).toBe(revision)
    expect(useCanvasStore.getState().calculationStatus).toBe('success')
    expect(storage.setItem).not.toHaveBeenCalled()
  } finally {
    useCanvasStore.setState(originalCanvas, true)
    useNodeDisplayStore.getState().restoreMode(originalMode)
    vi.unstubAllGlobals()
  }
})

it('restores display mode with changed calculation inputs on undo, redo and failed document application', () => {
  const canvas = useCanvasStore.getState(),
    original = captureDocumentSnapshot(canvas)
  /**
   * Restore the captured owners and republish the fixture graph.
   * @param snapshot - Document snapshot selected by undo or redo.
   */
  const restore = (snapshot: ReturnType<typeof captureDocumentSnapshot>) => {
    restoreSnapshot(snapshot)
    useCanvasStore.getState().setNodes(snapshot.nodes)
    useCanvasStore.getState().setEdges(snapshot.edges)
  }
  try {
    /**
     * Capture the current editable document for history.
     * @returns The current graph and editable document settings.
     */
    const capture = () => captureDocumentSnapshot(useCanvasStore.getState())
    const history = createHistory({ capture, restore })
    const initial = capture(),
      nextMode = initial.nodeDisplayMode === 'detailed' ? 'standard' : 'detailed'
    const nextTps = initial.environment.ticksPerSecond === 40 ? 60 : 40
    history.commit(() => {
      useSettingsStore.getState().setTps(nextTps)
      useNodeDisplayStore.getState().restoreMode(nextMode)
    })
    history.undo()
    expect(useSettingsStore.getState().units).toEqual(initial.environment)
    expect(useNodeDisplayStore.getState().mode).toBe(initial.nodeDisplayMode)
    history.redo()
    expect(useSettingsStore.getState().tps).toBe(nextTps)
    expect(useNodeDisplayStore.getState().mode).toBe(nextMode)
    expect(() =>
      history.commit(() => {
        useSettingsStore.getState().setTps(initial.environment.ticksPerSecond)
        useNodeDisplayStore.getState().restoreMode(initial.nodeDisplayMode)
        throw new Error('application failed')
      }),
    ).toThrow('application failed')
    expect(useSettingsStore.getState().tps).toBe(nextTps)
    expect(useNodeDisplayStore.getState().mode).toBe(nextMode)
  } finally {
    restore(original)
  }
})
