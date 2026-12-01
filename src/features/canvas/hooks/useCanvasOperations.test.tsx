import { fixtureValue } from '../../../../fixtures/assertions'
// @vitest-environment jsdom
import { act, type MouseEvent } from 'react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import type { Connection, Edge } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { portKey } from '@/common/utils/portAddress'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { mount } from '../../../../tests/helpers/reactDom'
import { useCanvasStore } from '../canvas.store'
import { useCanvasState } from './useCanvasState'
import { useUndoRedo } from './useUndoRedo'
import { useCanvasOperations } from './useCanvasOperations'

const original = useCanvasStore.getState()
const recipes = useRecipeStore.getState()
const settings = useSettingsStore.getState()
const nodes: GraphNode[] = [
  {
    id: 's',
    type: 'sourceNode',
    position: { x: 0, y: 0 },
    data: { ports: [{ portId: 's', category: 'item', id: 'ore', amount: 1 }] },
  },
  ...['t', 'u'].map(id => ({
    id,
    type: 'targetNode' as const,
    position: { x: 1, y: 0 },
    data: { ports: [{ portId: id, category: 'item', id: 'ore', amount: 1 }] },
  })),
]
const connection: Connection = { source: 's', sourceHandle: 's', target: 't', targetHandle: 't' }
const event = {} as MouseEvent
let mounted: ReturnType<typeof mount> | undefined

afterEach(() => {
  mounted?.unmount()
  vi.restoreAllMocks()
  useCanvasStore.setState(original, true)
  useSettingsStore.setState(settings, true)
  useRecipeStore.setState(recipes, true)
})

/** Mount the same graph, history and operation owners used by App.
 * @param snapshot - Additional synchronous work at the snapshot boundary.
 * @returns The latest rendered hook values.
 */
function start(snapshot: () => void = () => {}) {
  useCanvasStore.setState({ ...original, nodes: [], edges: [] }, true)
  let current:
    | {
        graph: ReturnType<typeof useCanvasState>
        history: ReturnType<typeof useUndoRedo>
        operations: ReturnType<typeof useCanvasOperations>
      }
    | undefined
  /** Compose the actual React/store owners without replacing their mutations.
   * @returns No rendered controls; the hooks expose their current state to the test.
   */
  function Harness() {
    const graph = useCanvasState(nodes, [])
    const history = useUndoRedo({ setNodes: graph.setNodes, setEdges: graph.setEdges })
    const operations = useCanvasOperations({
      /** Capture real undo history and notify the snapshot spy. */
      takeSnapshot: () => {
        history.takeSnapshot()
        snapshot()
      },
      /**
       * Use the origin as the insertion point in the fixture.
       * @returns A viewport center at canvas coordinates zero, zero.
       */
      getViewportCenter: () => ({ x: 0, y: 0 }),
    })
    current = { graph, history, operations }
    return null
  }
  mounted = mount(<Harness />)
  return () => {
    if (!current) throw new Error('Canvas hooks did not mount')
    return current
  }
}

it('keeps real history and graph refs synchronized through consecutive connections, deletion and undo/redo', () => {
  const snapshots: string[][] = []
  const read = start(() => snapshots.push(useCanvasStore.getState().edges.map(edge => edge.id)))
  vi.spyOn(Date, 'now').mockReturnValue(42)
  act(() => {
    read().operations.onConnect(connection)
    read().operations.onConnect({ ...connection, target: 'u', targetHandle: 'u' })
  })
  const connected = useCanvasStore.getState().edges
  expect(snapshots).toEqual([[], ['e-s-s-t-t-42']])
  expect(connected).toEqual([
    { ...connection, id: 'e-s-s-t-t-42', type: 'default' },
    { ...connection, target: 'u', targetHandle: 'u', id: 'e-s-s-u-u-42', type: 'default' },
  ])
  expect(read().graph.edgesRef.current).toBe(connected)
  act(() => read().graph.onEdgesChange([{ id: 'e-s-s-t-t-42', type: 'select', selected: true }]))
  expect(useCanvasStore.getState().edges).toHaveLength(2)
  act(() => read().history.undo())
  expect(useCanvasStore.getState().edges).toMatchObject([{ id: 'e-s-s-t-t-42', selected: true }])
  act(() => read().history.redo())
  expect(useCanvasStore.getState().edges).toHaveLength(2)
  act(() =>
    read().operations.onEdgeDoubleClick(event, { ...fixtureValue(connected[0]), source: 'stale' }),
  )
  expect(useCanvasStore.getState().edges.map(edge => edge.id)).toEqual(['e-s-s-u-u-42'])
  act(() => read().history.undo())
  expect(useCanvasStore.getState().edges).toHaveLength(2)
  act(() => read().history.redo())
  expect(read().graph.edgesRef.current).toBe(useCanvasStore.getState().edges)
  expect(read().graph.edgesRef.current.map(edge => edge.id)).toEqual(['e-s-s-u-u-42'])
})

it('mutates the current edge list after snapshot notifications and preserves those writes in undo/redo', () => {
  const injected: Edge = { id: 'injected', source: 'u', target: 't' }
  let extra = injected
  const read = start(() => {
    const state = useCanvasStore.getState()
    state.setEdges([...state.edges, extra])
  })
  act(() => read().operations.onConnect(connection))
  const connected = fixtureValue(useCanvasStore.getState().edges[1])
  expect(useCanvasStore.getState().edges).toEqual([injected, connected])
  extra = { ...injected, id: 'second' }
  act(() => read().operations.onEdgeDoubleClick(event, connected))
  expect(useCanvasStore.getState().edges).toEqual([injected, extra])
  act(() => read().history.undo())
  expect(useCanvasStore.getState().edges).toEqual([
    { ...injected, selected: false },
    { ...connected, selected: false },
  ])
  act(() => read().history.redo())
  expect(useCanvasStore.getState().edges.map(edge => edge.id)).toEqual(['injected', 'second'])
  act(() => {
    read().history.undo()
    read().history.undo()
  })
  expect(useCanvasStore.getState().edges).toEqual([])
})

it('validates fresh nodes, authoritative recipes and units before React rerenders', () => {
  const snapshot = vi.fn()
  const read = start(snapshot)
  const callback = read().operations
  const port = {
    portId: 'in',
    category: 'item',
    id: 'fresh',
    amount: 1,
    unit: [{ baseUnitId: 'sample', exponent: 1 }],
  }
  const recipe: RecipeNodeData = {
    recipe_id: 'r',
    machine_name: 'Machine',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    duration_seconds: 1,
    inputs: [port],
    outputs: [],
    metadata: {},
  }
  const fresh: Connection = { source: 's', sourceHandle: 'out', target: 'r', targetHandle: 'in' }
  expect(callback.isValidConnection(fresh)).toBe(false)
  act(() => {
    useCanvasStore.setState({
      nodes: [
        {
          ...fixtureValue(nodes[0]),
          type: 'sourceNode',
          data: { ports: [{ ...port, portId: 'out' }] },
        },
        { id: 'r', type: 'recipeNode', position: { x: 1, y: 0 }, data: { ...recipe, inputs: [] } },
      ],
    })
    useRecipeStore.setState({ recipes: { r: recipe } })
    expect(callback.isValidConnection(fresh)).toBe(false)
    useSettingsStore.getState().setEnvironment({
      ...DEFAULT_UNIT_SNAPSHOT,
      definitions: [...DEFAULT_UNIT_SNAPSHOT.definitions, { id: 'sample', symbol: 'sample' }],
    })
    expect(callback.isValidConnection(fresh)).toBe(true)
    callback.onConnect(fresh)
  })
  expect(snapshot).toHaveBeenCalledOnce()
  expect(useCanvasStore.getState().edges[0]).toMatchObject(fresh)
})

it('uses current capacity units for physical connections before recording history', () => {
  const snapshot = vi.fn()
  const read = start(snapshot)
  const { operations } = read()
  const canvas = useCanvasStore.getState()
  const mass = { baseUnitId: 'g', exponent: 1 }
  const perSecond = { baseUnitId: 's', exponent: -1 }
  const port = { category: 'mass', id: 'ore', amount: 1 }
  const position = { x: 0, y: 0 }
  const capacity = {
    scopeId: 'document',
    busId: 'default',
    semantics: { kind: 'capacity' as const, available: 1 },
  }
  act(() => {
    canvas.setNodes([
      {
        id: 's',
        position,
        type: 'sourceNode',
        data: { ports: [{ ...port, portId: 's', unit: [mass, perSecond] }] },
      },
      {
        id: 't',
        position,
        type: 'targetNode',
        data: { ports: [{ ...port, portId: 't', unit: [mass] }] },
      },
    ])
    expect(operations.isValidConnection(connection)).toBe(true)
    canvas.setNetworkConfiguration({
      version: 1,
      machines: {},
      ports: { [portKey('s', 's')]: capacity, [portKey('t', 't')]: capacity },
    })
    expect(operations.isValidConnection(connection)).toBe(false)
    operations.onConnect(connection)
  })
  expect(snapshot).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().edges).toEqual([])
  expect(read().history.canUndo).toBe(false)
})

it('rejects invalid or throwing port validation without history and propagates snapshot failures before ID creation', () => {
  const snapshot = vi.fn()
  const read = start(snapshot)
  act(() => {
    read().operations.onConnect({ ...connection, sourceHandle: 'missing' })
    useRecipeStore.setState({ recipes: {} })
    useCanvasStore.setState({
      nodes: [
        fixtureValue(nodes[0]),
        {
          id: 'r',
          type: 'recipeNode',
          position: { x: 1, y: 0 },
          data: {},
        },
      ],
    })
    read().operations.onConnect({ ...connection, target: 'r' })
  })
  expect(snapshot).not.toHaveBeenCalled()
  expect(read().history.canUndo).toBe(false)
  expect(useCanvasStore.getState().edges).toEqual([])
  act(() => useCanvasStore.setState({ nodes }))
  const failure = new Error('snapshot failed')
  const capture = vi.spyOn(useRecipeStore.getState(), 'dumpAll').mockImplementation(() => {
    throw failure
  })
  const clock = vi.spyOn(Date, 'now')
  expect(() => act(() => read().operations.onConnect(connection))).toThrow(failure)
  expect(() =>
    act(() =>
      read().operations.onEdgeDoubleClick(event, { id: 'absent', source: 's', target: 't' }),
    ),
  ).toThrow(failure)
  expect(clock).not.toHaveBeenCalled()
  expect(snapshot).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().edges).toEqual([])
  capture.mockRestore()
})

it('keeps React Flow deduplication and notification semantics while selected actions update', () => {
  const order: string[] = []
  const read = start(() => order.push('snapshot'))
  const state = useCanvasStore.getState()
  /**
   * Record the edge insertion and apply it to the real graph.
   * @param edge - Edge to add after the history snapshot.
   */
  const add = vi.fn((edge: Edge) => {
    order.push('add')
    state.addEdge(edge)
  })
  /**
   * Record the edge deletion and apply it to the real graph.
   * @param id - React Flow edge ID to remove.
   */
  const remove = vi.fn((id: string) => {
    order.push('remove')
    state.removeEdge(id)
  })
  act(() => useCanvasStore.setState({ addEdge: add, removeEdge: remove }))
  let timestamp = 0
  vi.spyOn(Date, 'now').mockImplementation(() => {
    order.push('id')
    return ++timestamp
  })
  const notify = vi.fn()
  onTestFinished(useCanvasStore.subscribe(notify))
  const before = useCanvasStore.getState()
  act(() => read().operations.onConnect(connection))
  const edges = useCanvasStore.getState().edges
  act(() => read().operations.onConnect(connection))
  expect(useCanvasStore.getState().edges).toBe(edges)
  expect(read().history.canUndo).toBe(true)
  act(() => read().operations.onEdgeDoubleClick(event, { ...fixtureValue(edges[0]), id: 'absent' }))
  expect(useCanvasStore.getState().edges).not.toBe(edges)
  expect(useCanvasStore.getState().edges[0]).toBe(edges[0])
  expect(notify).toHaveBeenCalledTimes(3)
  expect(order).toEqual(['snapshot', 'id', 'add', 'snapshot', 'id', 'add', 'snapshot', 'remove'])
  expect(add).toHaveBeenCalledTimes(2)
  expect(remove).toHaveBeenCalledWith('absent')
  for (const key of Object.keys(before) as (keyof typeof before)[])
    if (key !== 'edges') expect(useCanvasStore.getState()[key]).toBe(before[key])
})
