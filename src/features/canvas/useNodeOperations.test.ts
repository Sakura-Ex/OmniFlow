// @vitest-environment jsdom
import { act, createElement, useLayoutEffect } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount } from '../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../fixtures/assertions'
import { portKey } from '@/common/utils/portAddress'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import * as endpointComputation from '@/features/calculation/autoFillEndpoints'
import { useCanvasGraphRefs } from './hooks/useCanvasState'
import { useNodeOperations } from '@/features/recipe/hooks/useNodeOperations'

const original = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  settings: useSettingsStore.getState(),
}
let view: ReturnType<typeof mount> | undefined

beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
})
afterEach(() => {
  view?.unmount()
  act(() => {
    useCanvasStore.setState(original.canvas, true)
    useRecipeStore.setState(original.recipes, true)
    useSettingsStore.setState(original.settings, true)
  })
  vi.restoreAllMocks()
})

/**
 * Build a custom recipe with the requested identity.
 * @param id - Identity used for both recipe ID and machine label.
 * @returns A custom recipe fixture.
 */
const recipe = (id: string): RecipeNodeData => ({
  recipe_id: id,
  machine_name: id,
  system: 'custom',
  recipe_type_id: 'custom_generic',
  recipe_type_parameters: {},
  duration_seconds: 1,
  inputs: [{ portId: 'in', category: 'item', id: 'ore', amount: 1 }],
  outputs: [{ portId: 'out', category: 'item', id: 'plate', amount: 1 }],
  metadata: {},
})

/**
 * Seed the canvas store and mount the hook harness.
 * @returns The mounted hook harness, controlled refs, and last committed actions.
 */
const setup = () => {
  const nodes: Node[] = ['first', 'second', 'unselected'].map(id => ({
    id,
    type: 'recipeNode',
    selected: id !== 'unselected',
    position: { x: 0, y: 0 },
    data: {},
  }))
  for (const node of nodes) useRecipeStore.getState().setRecipe(node.id, recipe(node.id))
  useCanvasStore.getState().setNodes(nodes)
  /**
   * Apply the requested node update to the real canvas store.
   * @param nodes - Replacement canvas nodes.
   * @returns {void}
   */
  const setNodes = vi.fn((nodes: Node[]) => useCanvasStore.getState().setNodes(nodes))
  /**
   * Apply the requested edge update to the real canvas store.
   * @param edges - Replacement canvas edges.
   * @returns {void}
   */
  const setEdges = vi.fn((edges: Edge[]) => useCanvasStore.getState().setEdges(edges))
  /**
   * Capture independent history data at the snapshot boundary.
   * @returns Cloned nodes, edges, and network configuration.
   */
  const takeSnapshot = vi.fn(() =>
    structuredClone({
      nodes: useCanvasStore.getState().nodes,
      edges: useCanvasStore.getState().edges,
      configuration: useCanvasStore.getState().networkConfiguration,
    }),
  )
  const params = {
    setNodes,
    setEdges,
    takeSnapshot,
    lastSystemInputs: {},
    lastSystemOutputs: {},
  }
  let operations: ReturnType<typeof useNodeOperations> | undefined
  let graph: ReturnType<typeof useCanvasGraphRefs> | undefined
  /**
   * Publish the hook’s current actions after React commits.
   * @returns Null because the harness publishes actions without rendering controls.
   */
  const Harness = () => {
    const refs = useCanvasGraphRefs()
    const current = useNodeOperations({ ...params, ...refs })
    useLayoutEffect(() => {
      operations = current
      graph = refs
    })
    return null
  }
  view = mount(createElement(Harness))
  return {
    /**
     * Read the last committed hook actions or fail the fixture.
     * @returns The last committed node operations.
     */
    get operations() {
      return fixtureValue(operations)
    },
    ...fixtureValue(graph),
    setNodes,
    setEdges,
    takeSnapshot,
  }
}

it('fills all selected recipes with one pre-edit snapshot and one graph commit', () => {
  const action = setup()
  const before = structuredClone({
    nodes: action.nodesRef.current,
    edges: action.edgesRef.current,
    configuration: useCanvasStore.getState().networkConfiguration,
  })
  act(() => action.operations.handleAutoFillSelected())
  expect(action.takeSnapshot).toHaveBeenCalledOnce()
  expect(action.takeSnapshot).toHaveReturnedWith(before)
  expect(action.setNodes).toHaveBeenCalledOnce()
  expect(action.setEdges).toHaveBeenCalledOnce()
  expect(action.nodesRef.current).toHaveLength(7)
  expect(action.edgesRef.current).toHaveLength(4)
  expect(
    action.edgesRef.current.filter(edge => edge.target === 'first' || edge.source === 'first'),
  ).toHaveLength(2)
  expect(
    action.edgesRef.current.filter(edge => edge.target === 'second' || edge.source === 'second'),
  ).toHaveLength(2)
  expect(
    action.edgesRef.current.some(
      edge => edge.target === 'unselected' || edge.source === 'unselected',
    ),
  ).toBe(false)
  expect(Object.keys(useCanvasStore.getState().networkConfiguration.ports)).toHaveLength(4)
  expect(new Set(action.nodesRef.current.map(node => node.id)).size).toBe(7)
})

it('does not create another transaction when selected recipes are already complete', () => {
  const action = setup()
  act(() => action.operations.handleAutoFillSelected())
  action.takeSnapshot.mockClear()
  action.setNodes.mockClear()
  action.setEdges.mockClear()
  const before = structuredClone({
    nodes: action.nodesRef.current,
    edges: action.edgesRef.current,
    configuration: useCanvasStore.getState().networkConfiguration,
  })
  act(() => action.operations.handleAutoFillSelected())
  expect(action.takeSnapshot).not.toHaveBeenCalled()
  expect(action.setNodes).not.toHaveBeenCalled()
  expect(action.setEdges).not.toHaveBeenCalled()
  expect({
    nodes: action.nodesRef.current,
    edges: action.edgesRef.current,
    configuration: useCanvasStore.getState().networkConfiguration,
  }).toEqual(before)
})

it('uses live policies, units, recipes and refs across consecutive fills before a render', () => {
  const action = setup()
  const compute = vi.spyOn(endpointComputation, 'computeAutoFillEndpoints')
  const boundary = portKey('first', 'in')
  act(() => {
    useSettingsStore.getState().setTps(40)
    useCanvasStore.getState().setNetworkConfiguration({
      ...useCanvasStore.getState().networkConfiguration,
      ports: {
        [boundary]: {
          scopeId: 'document',
          busId: 'default',
          semantics: { kind: 'flow' },
          boundary: { kind: 'source', capacity: 1 },
        },
      },
    })
    useRecipeStore.getState().setRecipe('first', {
      ...recipe('first'),
      outputs: [{ portId: 'new-out', category: 'item', id: 'new-plate', amount: 2 }],
    })
    const { applyNodeChanges, setSelection } = useCanvasStore.getState()
    setSelection({ type: 'explicit', nodeIds: ['first'], edgeIds: [] })
    applyNodeChanges([
      { type: 'position', id: 'first', position: { x: 600, y: 300 }, dragging: true },
    ])
    action.operations.handleAutoFillSelected()
    action.operations.handleAutoFillSelected()
    action.operations.autoFillEndpoints('second')
  })
  expect(action.takeSnapshot).toHaveBeenCalledTimes(2)
  expect(action.setNodes).toHaveBeenCalledTimes(2)
  expect(action.setEdges).toHaveBeenCalledTimes(2)
  expect(action.nodesRef.current).toHaveLength(6)
  expect(action.edgesRef.current).toHaveLength(3)
  expect(action.edgesRef.current.filter(edge => edge.source === 'first')).toMatchObject([
    { sourceHandle: 'new-out' },
  ])
  expect(action.nodesRef.current.find(node => node.type === 'targetNode')).toMatchObject({
    position: { x: 900, y: 300 },
    data: { ports: [{ id: 'new-plate' }] },
  })
  expect(useCanvasStore.getState().nodes.find(node => node.id === 'first')?.position).toEqual({
    x: 600,
    y: 300,
  })
  expect(useCanvasStore.getState().networkConfiguration.ports[boundary]?.boundary).toEqual({
    kind: 'source',
    capacity: 1,
  })
  expect(Object.keys(useCanvasStore.getState().networkConfiguration.ports)).toHaveLength(4)
  expect(action.setNodes).toHaveBeenLastCalledWith(action.nodesRef.current)
  expect(action.setEdges).toHaveBeenLastCalledWith(action.edgesRef.current)
  expect(action.nodesRef.current).toBe(useCanvasStore.getState().nodes)
  expect(action.edgesRef.current).toBe(useCanvasStore.getState().edges)
  expect(compute).toHaveBeenCalledWith(
    expect.objectContaining({
      environment: useSettingsStore.getState().units,
      recipeNodeData: useRecipeStore.getState().recipes.first,
    }),
  )
})

it('refreshes callbacks when either selected action is replaced and snapshots before each mutation', () => {
  const action = setup()
  const previous = action.operations
  const updateNodeData = vi.fn(original.canvas.updateNodeData)
  const setNetworkConfiguration = vi.fn(original.canvas.setNetworkConfiguration)
  act(() => useCanvasStore.setState({ updateNodeData, setNetworkConfiguration }))
  expect(action.operations.updateNodeData).not.toBe(previous.updateNodeData)
  expect(action.operations.autoFillEndpoints).not.toBe(previous.autoFillEndpoints)
  expect(action.operations.handleAutoFillSelected).not.toBe(previous.handleAutoFillSelected)
  act(() => {
    action.operations.updateNodeData('first', { label: 'updated' })
    action.operations.autoFillEndpoints('first')
  })
  expect(updateNodeData).toHaveBeenCalledExactlyOnceWith('first', { label: 'updated' })
  expect(setNetworkConfiguration).toHaveBeenCalledExactlyOnceWith(
    useCanvasStore.getState().networkConfiguration,
  )
  expect(action.takeSnapshot).toHaveBeenCalledTimes(2)
  expect(fixtureValue(action.takeSnapshot.mock.invocationCallOrder[0])).toBeLessThan(
    fixtureValue(updateNodeData.mock.invocationCallOrder[0]),
  )
  expect(fixtureValue(action.takeSnapshot.mock.invocationCallOrder[1])).toBeLessThan(
    fixtureValue(action.setNodes.mock.invocationCallOrder[0]),
  )
  expect(fixtureValue(action.setNodes.mock.invocationCallOrder[0])).toBeLessThan(
    fixtureValue(setNetworkConfiguration.mock.invocationCallOrder[0]),
  )
  expect(fixtureValue(setNetworkConfiguration.mock.invocationCallOrder[0])).toBeLessThan(
    fixtureValue(action.setEdges.mock.invocationCallOrder[0]),
  )
})

it('leaves the whole document and history untouched if a later recipe cannot be prepared', () => {
  const action = setup()
  const compute = endpointComputation.computeAutoFillEndpoints
  vi.spyOn(endpointComputation, 'computeAutoFillEndpoints')
    .mockImplementationOnce(compute)
    .mockImplementationOnce(() => {
      throw new Error('Cannot prepare second recipe')
    })
  const before = structuredClone({
    nodes: action.nodesRef.current,
    edges: action.edgesRef.current,
    configuration: useCanvasStore.getState().networkConfiguration,
  })
  expect(() => act(() => action.operations.handleAutoFillSelected())).toThrow(
    'Cannot prepare second recipe',
  )
  expect(action.takeSnapshot).not.toHaveBeenCalled()
  expect(action.setNodes).not.toHaveBeenCalled()
  expect(action.setEdges).not.toHaveBeenCalled()
  expect({
    nodes: action.nodesRef.current,
    edges: action.edgesRef.current,
    configuration: useCanvasStore.getState().networkConfiguration,
  }).toEqual(before)
})
