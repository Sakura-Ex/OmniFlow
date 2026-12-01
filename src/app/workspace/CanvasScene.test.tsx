// @vitest-environment jsdom
import { act, useLayoutEffect, type ComponentProps } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Handle, Position, useStoreApi } from 'reactflow'
import { button, click, eventually, key, mount, required } from '../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../fixtures/assertions'
import {
  useBoundaryBatchCommit,
  useBoundaryCommit,
  usePlanningEditor,
} from '@/features/calculation/contexts/PlanningEditorContext'
import { useNetworkInspector } from '@/features/calculation/contexts/NetworkInspectorContext'
import { useRecipeEditor } from '@/features/recipe/contexts/RecipeEditorContext'
import { useEndpointEditor } from '@/features/canvas/contexts/EndpointEditorContext'
import { useNodeData } from '@/features/canvas/contexts/NodeDataContext'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { CanvasScene } from './CanvasScene'
import { useMenuController } from '../components/useMenuController'

/** Keep fixture callbacks aligned with the actual scene contract. */
type SceneProps = ComponentProps<typeof CanvasScene>
/** Read feature contexts from a ReactFlow node.
 * @returns Current application editing capabilities.
 */
function useCapabilities() {
  return {
    networkInspector: useNetworkInspector(),
    planning: usePlanningEditor(),
    boundaryCommit: useBoundaryCommit(),
    boundaryBatchCommit: useBoundaryBatchCommit(),
    recipeEditor: useRecipeEditor(),
    endpointEditor: useEndpointEditor(),
    nodeData: useNodeData(),
  }
}
let current: ReturnType<typeof useCapabilities>
let flow: ReturnType<typeof useStoreApi>
/** Publish committed fixture values from the renderer.
 * @returns A node with real connection handles.
 */
function Probe() {
  const capabilities = useCapabilities()
  const store = useStoreApi()
  useLayoutEffect(() => {
    current = capabilities
    flow = store
  })
  return (
    <>
      <Handle type="target" position={Position.Left} />
      <span>Renderer probe</span>
      <Handle type="source" position={Position.Right} />
    </>
  )
}
// Replace only node registration; renderer, contexts, edges and lifecycle children stay real.
vi.mock('@/features/canvas/canvas.flowConfig', () => ({
  nodeTypes: { sourceNode: Probe },
  edgeTypes: {},
}))
beforeEach(() => {
  // jsdom supplies no layout; simulate measurement inputs to the real renderer.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1
    },
  )
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      private callback: ResizeObserverCallback
      /** Retain the renderer's measurement callback.
       * @param callback - ReactFlow's observer notification handler.
       */
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      /** Deliver one synchronous measurement notification.
       * @param target - The renderer or node being observed.
       */
      observe(target: Element) {
        this.callback([{ target } as ResizeObserverEntry], this)
      }
      /** Notifications are synchronous, so releasing one target has no queued work. */
      unobserve() {}
      /** The fixture owns no background observer subscription. */
      disconnect() {}
    },
  )
})
afterEach(() => vi.restoreAllMocks())

/** Create independent capabilities for each render.
 * @returns Graph inputs and fresh application callbacks.
 */
function props() {
  return {
    nodes: [
      { id: 'a', type: 'sourceNode', position: { x: 0, y: 0 }, data: {}, selected: true },
      { id: 'b', type: 'sourceNode', position: { x: 1000, y: 0 }, data: {} },
    ],
    edges: [{ id: 'ab', source: 'a', target: 'b' }],
    groups: [{ id: 'g', name: 'Machines', nodeIds: ['a', 'b'] }],
    onNodesChange: vi.fn(),
    onEdgesChange: vi.fn(),
    takeDragSnapshot: vi.fn(),
    onConnect: vi.fn(),
    /**
     * Accept the fixture connection so the test can exercise canvas interaction.
     * @returns True to permit the connection.
     */
    isValidConnection: vi.fn(() => true),
    onEdgeDoubleClick: vi.fn<SceneProps['onEdgeDoubleClick']>(),
    onCanvasClick: vi.fn(),
    onInit: vi.fn<SceneProps['onInit']>(),
    onUpdateNodeInternalsReady: vi.fn<SceneProps['onUpdateNodeInternalsReady']>(),
    loadedGraphToFit: null,
    onLoadedGraphFitted: vi.fn(),
    networkInspector: vi.fn(),
    planning: vi.fn(),
    boundaryCommit: vi.fn(),
    boundaryBatchCommit: vi.fn(),
    recipeEditor: { onEdit: vi.fn(), onAutoFill: vi.fn() },
    endpointEditor: { onEdit: vi.fn() },
    nodeData: { updateNodeData: vi.fn() },
  } satisfies SceneProps
}

it.each([
  { name: 'single node', selector: '[data-id="a"]', multi: false },
  { name: 'selection rectangle', selector: '.react-flow__nodesselection-rect', multi: true },
])(
  'records history on the first move of a $name drag and preserves redo on a click',
  async ({ selector, multi }) => {
    const scene = props()
    const original = useCanvasStore.getState()
    const result = { status: 'success' as const }
    useCanvasStore.setState({
      nodes: scene.nodes.map(node => ({ ...node, selected: multi || node.selected })),
      lastCalculationResult: result,
    })
    let history: ReturnType<typeof useUndoRedo> | undefined
    /** Connect the renderer's drag events to the actual document and history owners.
     * @returns The controlled canvas with the current geometry.
     */
    function DragScene() {
      const nodes = useCanvasStore(state => state.nodes)
      const currentHistory = useUndoRedo({
        setNodes: original.setNodes,
        setEdges: original.setEdges,
      })
      useLayoutEffect(() => {
        history = currentHistory
      })
      return (
        <CanvasScene
          {...scene}
          nodes={nodes}
          takeDragSnapshot={currentHistory.takeSnapshot}
          onNodesChange={original.applyNodeChanges}
        />
      )
    }
    const view = mount(<DragScene />)
    try {
      act(() => {
        fixtureValue(history).commitEdit(() =>
          original.applyNodeChanges([{ type: 'position', id: 'a', position: { x: 5, y: 0 } }]),
        )
        fixtureValue(history).undo()
      })
      const before = useCanvasStore.getState().nodes
      if (multi) act(() => flow.setState({ nodesSelectionActive: true }))
      const node = required(selector)
      /**
       * Send the DOM events used by the renderer's drag handler.
       * @param target - Dragged node or the window receiving the captured gesture.
       * @param type - Mouse event name.
       * @param x - Horizontal pointer coordinate.
       * @returns No value.
       */
      const mouse = (target: EventTarget, type: string, x: number) =>
        act(() => {
          const event = new MouseEvent(type, { bubbles: true, clientX: x })
          Object.defineProperty(event, 'view', { value: window })
          target.dispatchEvent(event)
        })
      mouse(node, 'mousedown', 10)
      expect(fixtureValue(history).canUndo).toBe(false)
      expect(fixtureValue(history).canRedo).toBe(true)
      mouse(window, 'mouseup', 10)
      expect(fixtureValue(history).canUndo).toBe(false)
      expect(fixtureValue(history).canRedo).toBe(true)
      mouse(node, 'mousedown', 10)
      mouse(window, 'mousemove', 30)
      expect(fixtureValue(history).canUndo).toBe(true)
      expect(fixtureValue(history).canRedo).toBe(false)
      const moved = useCanvasStore.getState().nodes
      expect(moved[0]?.dragging).toBe(true)
      expect(moved[0]?.position.x).not.toBe(before[0]?.position.x)
      expect(moved[0]?.data).toBe(before[0]?.data)
      if (multi) {
        expect(moved[1]?.position.x).not.toBe(before[1]?.position.x)
        expect(moved[1]?.data).toBe(before[1]?.data)
      } else {
        expect(moved[1]).toBe(before[1])
      }
      mouse(window, 'mousemove', 60)
      mouse(window, 'mouseup', 60)
      // React Flow suppresses the click immediately following a drag for one browser turn.
      await new Promise(resolve => setTimeout(resolve, 0))
      const final = useCanvasStore.getState()
      expect(final.nodes[0]?.dragging).toBe(false)
      expect(final.nodes[0]?.position.x).not.toBe(moved[0]?.position.x)
      expect(final.lastCalculationResult).toBe(result)
      act(() => fixtureValue(history).undo())
      expect(useCanvasStore.getState().nodes.map(node => node.position)).toEqual(
        before.map(node => node.position),
      )
      expect(fixtureValue(history).canUndo).toBe(false)
      act(() => fixtureValue(history).redo())
      expect(useCanvasStore.getState().nodes.map(node => node.position)).toEqual(
        final.nodes.map(node => node.position),
      )
    } finally {
      view.unmount()
      useCanvasStore.setState(original, true)
    }
  },
)

it.each(['.react-flow__pane', '[data-id="a"]'])(
  'closes the shared menu controller through a real canvas click on %s without mousedown',
  selector => {
    const scene = props()
    /** Keep the same menu owner mounted beside the renderer across dismissals.
     * @returns Menu state and the real scene sharing one dismissal callback.
     */
    function MenuScene() {
      const { menuRef, openMenu, setOpenMenu, closeMenus } = useMenuController('file')
      return (
        <>
          <div ref={menuRef}>
            <button onClick={() => setOpenMenu('file')}>Open menu</button>
            <output data-menu-state>{openMenu}</output>
          </div>
          <CanvasScene {...scene} onCanvasClick={closeMenus} />
        </>
      )
    }
    mount(<MenuScene />)
    const renderer = required('.react-flow')
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(required('[data-menu-state]').textContent).toBe('file')
      click(required<HTMLElement>(selector))
      expect(required('[data-menu-state]').textContent).toBe('')
      click(button('Open menu'))
      expect(required('.react-flow')).toBe(renderer)
    }
  },
)

it('keeps the real renderer and consumers mounted while updating every application capability', async () => {
  const first = props()
  const view = mount(<CanvasScene {...first} loadedGraphToFit={first.nodes} />)
  await eventually(() => expect(first.onLoadedGraphFitted).toHaveBeenCalledOnce())
  await eventually(() => expect(first.onInit).toHaveBeenCalledOnce())
  const instance = fixtureValue(first.onInit.mock.calls[0])[0]
  const renderer = required('.react-flow')
  const node = required<HTMLElement>('[data-id="a"]')
  const bridge = fixtureValue(first.onUpdateNodeInternalsReady.mock.calls[0])[0]
  const stableOptions = flow.getState().defaultEdgeOptions
  expect(flow.getState()).toMatchObject({
    minZoom: 0.08,
    maxZoom: 1.35,
    fitViewOnInit: true,
    fitViewOnInitOptions: { padding: 0.2 },
  })
  expect(stableOptions).toEqual({
    type: 'default',
    style: { stroke: 'var(--edge-default)', strokeWidth: 2 },
    interactionWidth: 20,
  })
  expect(required('[data-group-id="g"]').textContent).toContain('Machines')
  expect(document.querySelector('.react-flow__attribution')).toBeNull()
  const next = props()
  fixtureValue(next.nodes[0]).position = { x: 20, y: 30 }
  view.render(<CanvasScene {...next} />)
  await eventually(() => expect(instance.getNode('a')?.position).toEqual({ x: 20, y: 30 }))
  expect(required('.react-flow')).toBe(renderer)
  expect(required('[data-id="a"]')).toBe(node)
  expect(next.onInit).not.toHaveBeenCalled()
  expect(next.onUpdateNodeInternalsReady).toHaveBeenCalledExactlyOnceWith(bridge)
  expect(flow.getState().defaultEdgeOptions).toBe(stableOptions)
  expect(current).toEqual({
    networkInspector: next.networkInspector,
    planning: next.planning,
    boundaryCommit: next.boundaryCommit,
    boundaryBatchCommit: next.boundaryBatchCommit,
    recipeEditor: next.recipeEditor,
    endpointEditor: next.endpointEditor,
    nodeData: next.nodeData,
  })
  act(() => {
    current.networkInspector?.('a', 'port')
    current.planning('a')
    current.boundaryCommit('a', 'port', { kind: 'source', capacity: 2 })
    current.boundaryBatchCommit('a', { port: { kind: 'source', capacity: 3 } })
    current.recipeEditor.onEdit('a')
    current.recipeEditor.onAutoFill('a')
    current.endpointEditor.onEdit('a', 'source', {})
    current.nodeData.updateNodeData('a', { label: 'Updated' })
  })
  expect(next.networkInspector).toHaveBeenCalledExactlyOnceWith('a', 'port')
  expect(next.planning).toHaveBeenCalledExactlyOnceWith('a')
  expect(next.boundaryCommit).toHaveBeenCalledExactlyOnceWith('a', 'port', {
    kind: 'source',
    capacity: 2,
  })
  expect(next.boundaryBatchCommit).toHaveBeenCalledExactlyOnceWith('a', {
    port: { kind: 'source', capacity: 3 },
  })
  expect(next.recipeEditor.onEdit).toHaveBeenCalledExactlyOnceWith('a')
  expect(next.recipeEditor.onAutoFill).toHaveBeenCalledExactlyOnceWith('a')
  expect(next.endpointEditor.onEdit).toHaveBeenCalledExactlyOnceWith('a', 'source', {})
  expect(next.nodeData.updateNodeData).toHaveBeenCalledExactlyOnceWith('a', { label: 'Updated' })
  const state = flow.getState()
  expect(state.onEdgesChange).toBe(next.onEdgesChange)
  expect(state.onConnect).toBe(next.onConnect)
  expect(state.isValidConnection).toBe(next.isValidConnection)
  const connection = { source: 'a', target: 'b', sourceHandle: null, targetHandle: null }
  act(() => {
    state.onNodesChange?.([{ id: 'a', type: 'select', selected: true }])
    state.onEdgesChange?.([{ id: 'ab', type: 'remove' }])
    state.onConnect?.(connection)
  })
  expect(next.onNodesChange).toHaveBeenLastCalledWith([{ id: 'a', type: 'select', selected: true }])
  expect(next.onEdgesChange).toHaveBeenLastCalledWith([{ id: 'ab', type: 'remove' }])
  expect(next.onConnect).toHaveBeenCalledExactlyOnceWith(connection)
  expect(state.isValidConnection?.(connection)).toBe(true)
  click(node)
  click(required<HTMLElement>('.react-flow__pane'))
  expect(next.onCanvasClick).toHaveBeenCalledTimes(2)
  void act(() =>
    required('.react-flow__edge').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })),
  )
  expect(next.onEdgeDoubleClick.mock.calls[0]?.[1]).toMatchObject({
    id: 'ab',
    source: 'a',
    target: 'b',
  })
  expect(next.takeDragSnapshot).not.toHaveBeenCalled()
  expect(instance.getNode('a')?.selected).toBe(true)
  const changes = next.onNodesChange.mock.calls.length
  await act(() => {
    key(renderer as HTMLElement, 'Backspace')
    return Promise.resolve()
  })
  expect(next.onNodesChange).toHaveBeenCalledTimes(changes)
  act(() => bridge('a'))
  expect(instance.getNodes()).toHaveLength(2)
})

it('completes an empty replacement through the real renderer and starts a fresh pending-fit lifetime', async () => {
  const callbacks = props()
  const view = mount(
    <CanvasScene {...callbacks} nodes={[]} edges={[]} groups={[]} loadedGraphToFit={[]} />,
  )
  await eventually(() => expect(callbacks.onLoadedGraphFitted).toHaveBeenCalledOnce())
  view.render(<CanvasScene {...callbacks} nodes={[]} edges={[]} groups={[]} />)
  view.render(
    <CanvasScene {...callbacks} nodes={[]} edges={[]} groups={[]} loadedGraphToFit={[]} />,
  )
  await eventually(() => expect(callbacks.onLoadedGraphFitted).toHaveBeenCalledTimes(2))
  await eventually(() => expect(callbacks.onInit).toHaveBeenCalledOnce())
})
