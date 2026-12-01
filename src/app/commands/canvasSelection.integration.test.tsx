// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import type { Edge } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import { createSelectCommands } from '@/app/commands/selectCommands'
import { dispatchCommand } from '@/app/commands/command'
import { createEditorGuard } from '@/app/workspace/editorGuard'
import { applyTraceSelection, traceInputKey } from '../workspace/traceSelection'
import { captureNetworkInput } from '@/features/canvas/networkInput'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { mount } from '../../../tests/helpers/reactDom'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useCanvasOperations } from '@/features/canvas/hooks/useCanvasOperations'
import { useCanvasState } from '@/features/canvas/hooks/useCanvasState'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'

const original = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  settings: useSettingsStore.getState(),
}
const nodes: GraphNode[] = [
  { id: 'a', type: 'sourceNode', position: { x: 1, y: 2 }, data: { ports: [] } },
  { id: 'b', type: 'targetNode', position: { x: 3, y: 4 }, data: { ports: [] }, hidden: true },
]
const edges: Edge[] = [{ id: 'ab', source: 'a', target: 'b', hidden: true }]
let view: ReturnType<typeof mount> | undefined

afterEach(() => {
  view?.unmount()
  useCanvasStore.setState(original.canvas, true)
  useRecipeStore.setState(original.recipes, true)
  useSettingsStore.setState(original.settings, true)
})

/** Read both selection kinds from the same published snapshot.
 * @param state - One current canvas snapshot.
 * @returns Selected node and edge identities.
 */
function selected(state = useCanvasStore.getState()) {
  return [
    state.nodes.filter(node => node.selected).map(node => node.id),
    state.edges.filter(edge => edge.selected).map(edge => edge.id),
  ]
}

it('applies live selection atomically and preserves every other authority and object field', () => {
  const { setSelection, setCalculationResult, resetCanvas } = useCanvasStore.getState()
  resetCanvas()
  useCanvasStore.setState({ nodes, edges, isDirty: false })
  expect(useCanvasStore.getState().setSelection).toBe(setSelection)
  setSelection({ type: 'none' })
  expect(useCanvasStore.getState().nodes.every(node => node.selected === false)).toBe(true)
  expect(useCanvasStore.getState().edges.every(edge => edge.selected === false)).toBe(true)
  setCalculationResult({
    status: 'success',
    node_results: { a: { actual_amounts: { 'endpoint:0': 2 } } },
    system_inputs: {},
    system_outputs: {},
    bom: {},
  })
  // Retain an old action reference across graph replacement; membership comes from live state.
  useCanvasStore.setState(state => ({
    nodes: [...state.nodes, { ...fixtureValue(nodes[0]), id: 'late', selected: true }],
    edges: [...state.edges, { id: 'late-edge', source: 'b', target: 'late', selected: true }],
    groups: [{ id: 'group', name: 'Retained', nodeIds: ['a'] }],
    networkConfiguration: {
      ...state.networkConfiguration,
      machines: { a: { installed: null, operatingUpper: 3 } },
    },
  }))
  const before = useCanvasStore.getState()
  const snapshots: ReturnType<typeof selected>[] = []
  const unsubscribe = useCanvasStore.subscribe(state => snapshots.push(selected(state)))
  try {
    setSelection({ type: 'all' })
    expect(useCanvasStore.getState().nodes[2]).toBe(before.nodes[2])
    expect(snapshots).toEqual([
      [
        ['a', 'b', 'late'],
        ['ab', 'late-edge'],
      ],
    ])
    setSelection({ type: 'all' })
    expect(snapshots).toHaveLength(1)
    setSelection({ type: 'explicit', nodeIds: ['b', 'missing'], edgeIds: ['ab', 'missing'] })
    expect(snapshots.at(-1)).toEqual([['b'], ['ab']])
    setSelection({ type: 'invert' })
    expect(snapshots.at(-1)).toEqual([['a', 'late'], ['late-edge']])
    setSelection({ type: 'none' })
    expect(snapshots.at(-1)).toEqual([[], []])
    const after = useCanvasStore.getState()
    setSelection({ type: 'none' })
    expect(useCanvasStore.getState()).toBe(after)
    expect(snapshots).toHaveLength(4)
    for (const key of Object.keys(before) as (keyof typeof before)[]) {
      if (key !== 'nodes' && key !== 'edges') expect(after[key], key).toBe(before[key])
    }
    for (const [index, node] of after.nodes.entries()) {
      const previousNode = fixtureValue(before.nodes[index])
      for (const key of Object.keys(node) as (keyof typeof node)[]) {
        if (key !== 'selected') expect(node[key]).toBe(previousNode[key])
      }
      expect(node.data).toBe(previousNode.data)
      expect(node.position).toBe(previousNode.position)
    }
    for (const [index, edge] of after.edges.entries()) {
      const previousEdge = fixtureValue(before.edges[index])
      for (const key of Object.keys(edge) as (keyof typeof edge)[]) {
        if (key !== 'selected') expect(edge[key]).toBe(previousEdge[key])
      }
    }
    setSelection({ type: 'explicit', nodeIds: [], edgeIds: [] })
    expect(useCanvasStore.getState()).toBe(after)
    const baseline = traceInputKey(captureNetworkInput().input)
    expect(
      applyTraceSelection(
        baseline,
        { nodeIds: ['a'], edgeIds: ['ab'], hasPath: true },
        setSelection,
      ),
    ).toBe('applied')
    expect(snapshots).toHaveLength(5)
    expect(snapshots.at(-1)).toEqual([['a'], ['ab']])
    expect(useCanvasStore.getState().nodes[0]?.data).toBe(before.nodes[0]?.data)
    expect(useCanvasStore.getState().lastCalculationResult).toBe(before.lastCalculationResult)
  } finally {
    unsubscribe()
  }
})

it('retains command authorization, synchronizes graph refs and leaves real history unchanged', () => {
  const guard = createEditorGuard()
  const request = vi.fn(guard.request)
  let current!: {
    graph: ReturnType<typeof useCanvasState>
    history: ReturnType<typeof useUndoRedo>
    operations: ReturnType<typeof useCanvasOperations>
  }
  /** Mount actual graph refs, history and selection handlers together.
   * @returns No UI; actions and committed refs are exposed for integration assertions.
   */
  function Harness() {
    const graph = useCanvasState(nodes, edges)
    const history = useUndoRedo({ setNodes: graph.setNodes, setEdges: graph.setEdges })
    const operations = useCanvasOperations({
      takeSnapshot: history.takeSnapshot,
      /**
       * Return the origin as the mocked viewport center.
       * @returns Coordinate pair at the origin.
       */
      getViewportCenter: () => ({ x: 0, y: 0 }),
    })
    useLayoutEffect(() => {
      current = { graph, history, operations }
    })
    return null
  }
  view = mount(<Harness />)
  const commands = createSelectCommands({
    nodes: current.graph.nodes,
    edges: current.graph.edges,
    request,
    ...current.operations,
    onTraceSelection: vi.fn(),
    includeGlobalBus: false,
    onToggleGlobalBus: vi.fn(),
  })
  /**
   * Read the selection using the latest graph references exposed by the harness.
   * @returns Selected node and edge identifiers.
   */
  const readRefs = () =>
    selected({
      ...useCanvasStore.getState(),
      nodes: current.graph.nodesRef.current,
      edges: current.graph.edgesRef.current,
    })
  act(() =>
    current.history.commitEdit(() => {
      useCanvasStore.getState().setNodes(
        current.graph.nodes.map(node => ({
          ...node,
          position: { x: node.position.x + 10, y: node.position.y },
        })),
      )
    }),
  )
  expect(current.history.canUndo).toBe(true)
  act(() => current.history.undo())
  expect(current.history.canUndo).toBe(false)
  expect(current.history.canRedo).toBe(true)
  guard.register({
    dirty: true,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    discard: vi.fn(),
  })
  act(() => {
    void dispatchCommand(commands.selectAll)
  })
  expect(request).toHaveBeenCalledTimes(1)
  expect(selected()).toEqual([[], []])
  guard.cancel()
  act(() => {
    void dispatchCommand(commands.invertSelection)
  })
  expect(request).toHaveBeenCalledTimes(1)
  expect(selected()).toEqual([['a', 'b'], ['ab']])
  expect(readRefs()).toEqual(selected())
  // Recompose availability while keeping mutation behavior with the same live owner.
  const clear = createSelectCommands({
    nodes: current.graph.nodes,
    edges: current.graph.edges,
    request,
    ...current.operations,
    onTraceSelection: vi.fn(),
    includeGlobalBus: false,
    onToggleGlobalBus: vi.fn(),
  }).clearSelection
  act(() => {
    void dispatchCommand(clear)
  })
  expect(guard.getSnapshot().asking).toBe(true)
  expect(selected()).toEqual([['a', 'b'], ['ab']])
  guard.cancel()
  act(() => {
    void dispatchCommand(clear)
  })
  act(() => guard.discard())
  expect(selected()).toEqual([[], []])
  expect(readRefs()).toEqual(selected())
  act(() => {
    void dispatchCommand(commands.selectAll)
  })
  act(() => guard.discard())
  expect(selected()).toEqual([['a', 'b'], ['ab']])
  expect(current.history.canUndo).toBe(false)
  expect(current.history.canRedo).toBe(true)
  act(() => current.history.redo())
  expect(current.graph.nodes[0]?.position.x).toBe(fixtureValue(nodes[0]).position.x + 10)
  expect(selected()).toEqual([['a', 'b'], ['ab']])
})
