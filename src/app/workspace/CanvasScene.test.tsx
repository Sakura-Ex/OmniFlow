// @vitest-environment jsdom
import { act, useLayoutEffect, type ComponentProps } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Handle, Position, useStoreApi } from 'reactflow'
import { button, click, eventually, key, mount, required } from '../../../tests/helpers/reactDom'
import {
  useBoundaryBatchCommit,
  useBoundaryCommit,
  usePlanningEditor,
} from '@/features/calculation/contexts/PlanningEditorContext'
import { useNetworkInspector } from '@/features/calculation/contexts/NetworkInspectorContext'
import { useRecipeEditor } from '@/features/recipe/contexts/RecipeEditorContext'
import { useEndpointEditor } from '@/features/canvas/contexts/EndpointEditorContext'
import { useNodeData } from '@/features/canvas/contexts/NodeDataContext'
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
    onNodeDragStart: vi.fn(),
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
  const instance = first.onInit.mock.calls[0]![0]
  const renderer = required('.react-flow')
  const node = required<HTMLElement>('[data-id="a"]')
  const bridge = first.onUpdateNodeInternalsReady.mock.calls[0]![0]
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
  next.nodes[0]!.position = { x: 20, y: 30 }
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
  expect(state.onNodesChange).toBe(next.onNodesChange)
  expect(state.onEdgesChange).toBe(next.onEdgesChange)
  expect(state.onNodeDragStart).toBe(next.onNodeDragStart)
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
  state.onNodeDragStart?.(
    next.onEdgeDoubleClick.mock.calls[0]![0],
    state.getNodes()[0]!,
    state.getNodes(),
  )
  expect(next.onNodeDragStart.mock.calls[0]?.[1]).toMatchObject({ id: 'a' })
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
