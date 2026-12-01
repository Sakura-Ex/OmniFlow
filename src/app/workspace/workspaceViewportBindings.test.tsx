// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react'
import { assert, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import type { Node, ReactFlowInstance, Rect, Viewport } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useCanvasOperations } from '@/features/canvas/hooks/useCanvasOperations'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { click, mount, required } from '../../../tests/helpers/reactDom'
import { useWorkspace } from './useWorkspace'
import { useWorkspacePreferences } from './workspacePreferences'
import { useWorkspaceViewportBindings, useViewportCenter } from './workspaceViewportBindings'

const original = useCanvasStore.getState(),
  recipes = useRecipeStore.getState()
const panels = useWorkspacePreferences.getState()
const rendered: GraphNode[] = ['a', 'b'].map((id, index) => ({
  id,
  type: 'sourceNode',
  data: { ports: [] },
  position: { x: 10000 + index * 1200, y: 100 },
  width: 100,
  height: 80,
}))
const prior = { x: 37, y: -12, zoom: 0.65 }
let measured: Node[], flow: { current: ReactFlowInstance | null }
const fitView = vi.fn(),
  setViewport = vi.fn<(viewport: Viewport) => void>()
/**
 * Return the viewport before the diagnostic navigation.
 * @returns Prior viewport recorded by the fixture.
 */
const getViewport = vi.fn(() => prior)
/**
 * Translate coordinates from the fixture screen origin into canvas space.
 * @param point - Screen pixel coordinates from the viewport adapter.
 * @returns Canvas position translated by the fixture's origin.
 */
const screenToFlowPosition = vi.fn((point: { x: number; y: number }) => ({
  x: point.x - 400,
  y: point.y - 200,
}))
const order: string[] = []
/** Record network inspector closure in the test action order. */
const close = () => {
  order.push('close')
}
/**
 * Resolve diagnostic targets after recording resolution order.
 * @returns Node IDs reached by the diagnostic navigation.
 */
const resolve = vi.fn(() => {
  order.push('resolve')
  return { nodeIds: ['a', 'b'], portKeys: [], edgeIds: [] }
})
let current: {
  centre: ReturnType<typeof useViewportCenter>
  bindings: ReturnType<typeof useWorkspaceViewportBindings>
  workspace: ReturnType<typeof useWorkspace>
  operations: ReturnType<typeof useCanvasOperations>
}
/** Compose the production owners; only renderer methods and browser geometry are controlled.
 * @param root0 - Render inputs.
 * @param root0.nodes - Nodes captured by this render.
 * @returns A real event control for group location.
 */
function Harness({ nodes = rendered }: { nodes?: GraphNode[] }) {
  const centre = useViewportCenter(flow)
  const operations = useCanvasOperations({
    /** Provide a no-op history snapshot binding. */
    takeSnapshot: () => {},
    getViewportCenter: centre,
  })
  const workspace = useWorkspace({
    nodes,
    edges: [],
    flow,
    /**
     * Invoke the proposed document action in the test guard.
     * @param action - Synchronous edit or selection action.
     * @returns {void}
     */
    request: action => action(),
    /** Provide the editor activation callback required by the test harness. */
    activate: () => {},
  })
  const bindings = useWorkspaceViewportBindings({
    flowRef: flow,
    nodes,
    locateMany: workspace.locateMany,
    closeNetworkInspection: close,
    locateProblemEvidence: resolve,
  })
  useLayoutEffect(() => {
    current = { centre, operations, workspace, bindings }
  })
  return (
    <button onClick={() => bindings.locateBrowserMembers(['a', 'b', 'a'])}>Locate group</button>
  )
}
/** Supply world-space DOM rectangles through the real selector and element methods.
 * @param selector - Existing element to measure.
 * @param x - Left screen coordinate.
 * @param y - Top screen coordinate.
 * @param width - CSS-pixel width.
 * @param height - CSS-pixel height.
 * @returns The controlled native measurement method.
 */
function geometry(selector: string, x: number, y: number, width: number, height: number) {
  return vi
    .spyOn(required(selector), 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(x, y, width, height))
}
/** Assert actual world-space placement, independently of viewport fitting calculations.
 * @param viewport - Navigation's resulting transform.
 * @param rect - Complete canvas envelope to locate.
 * @param area - Unobscured world-space left, top, right and bottom.
 */
function inside(viewport: Viewport, rect: Rect, area: number[]) {
  const [left, top, right, bottom] = area
  assert.isDefined(left)
  assert.isDefined(top)
  assert.isDefined(right)
  assert.isDefined(bottom)
  expect(240 + rect.x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(left)
  expect(70 + rect.y * viewport.zoom + viewport.y).toBeGreaterThanOrEqual(top)
  expect(240 + (rect.x + rect.width) * viewport.zoom + viewport.x).toBeLessThanOrEqual(right)
  expect(70 + (rect.y + rect.height) * viewport.zoom + viewport.y).toBeLessThanOrEqual(bottom)
  expect(240 + (rect.x + rect.width / 2) * viewport.zoom + viewport.x).toBeCloseTo(
    (left + right) / 2,
  )
  expect(70 + (rect.y + rect.height / 2) * viewport.zoom + viewport.y).toBeCloseTo(
    (top + bottom) / 2,
  )
}
beforeEach(() => {
  useCanvasStore.setState({ ...original, nodes: rendered, edges: [], groups: [] }, true)
  useWorkspacePreferences.setState({ objects: true, properties: false })
  measured = rendered.map((node, index) => ({
    ...node,
    position: { x: index * 600 - 100, y: index * 500 },
  }))
  flow = {
    current: {
      fitView,
      setViewport,
      getViewport,
      screenToFlowPosition,
      /**
       * Read the measured graph nodes supplied by the viewport fixture.
       * @returns Rendered node measurements.
       */
      getNodes: () => measured,
    } as unknown as ReactFlowInstance,
  }
  order.length = 0
  setViewport.mockImplementation(() => {
    order.push('navigate')
  })
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    /** Stub event registration for the mock browser capability. */
    addEventListener: () => {},
    /** Stub event unregistration for the mock browser capability. */
    removeEventListener: () => {},
  }))
  document.body.innerHTML =
    '<div class="react-flow"></div><div class="canvas-notices"></div><aside data-network-inspector></aside>'
  geometry('.react-flow', 240, 70, 1200, 900)
  geometry('.canvas-notices', 260, 100, 300, 150)
  geometry('[data-network-inspector]', 1040, 100, 400, 700)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  useCanvasStore.setState(original, true)
  useRecipeStore.setState(recipes, true)
  useWorkspacePreferences.setState(panels, true)
})

it('keeps the centre reader stable and uses current flow and DOM geometry for every creation consumer', () => {
  const view = mount(<Harness />),
    centre = current.centre
  view.render(<Harness />)
  expect(current.centre).toBe(centre)
  /**
   * Supply a replacement conversion after the viewport adapter changes.
   * @returns Canvas coordinates from the replacement adapter.
   */
  const replacement = vi.fn(() => ({ x: 701, y: 902 }))
  flow.current = { ...flow.current, screenToFlowPosition: replacement } as ReactFlowInstance
  geometry('.react-flow', 500, 300, 600, 400)
  expect(centre()).toEqual({ x: 701, y: 902 })
  expect(replacement).toHaveBeenLastCalledWith({ x: 800, y: 500 })
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  let sequence = 0
  vi.spyOn(Date, 'now').mockImplementation(() => ++sequence)
  for (const add of [
    current.operations.handleAddSplitter,
    current.operations.handleAddSource,
    current.operations.handleAddFurnace,
    current.operations.handleAddCustomRecipe,
    current.operations.handleAddTarget,
  ]) {
    act(add)
    expect(useCanvasStore.getState().nodes.at(-1)?.position).toEqual({ x: 701, y: 902 })
  }
  const instance = flow.current
  flow.current = null
  expect(centre()).toEqual({ x: 300, y: 200 })
  flow.current = instance
  required('.react-flow').remove()
  expect(centre()).toEqual({ x: 300, y: 200 })
})

it('fits fresh renderer members and complete live group outlines, retaining one return view and selection', () => {
  mount(<Harness />)
  useCanvasStore.setState({
    groups: [
      { id: 'g', name: 'Group', nodeIds: ['a', 'b'] },
      { id: 'partial', name: 'Partial', nodeIds: ['a', 'outside'] },
      { id: 'empty', name: 'Empty', nodeIds: [] },
    ],
  })
  const before = useCanvasStore.getState()
  // A replacement renderer and drag frame arrive after the callbacks were created.
  measured = measured.map(node => ({
    ...node,
    position: { x: node.position.x - 200, y: node.position.y - 50 },
  }))
  flow.current = {
    ...flow.current,
    /**
     * Read the measured graph nodes supplied by the viewport fixture.
     * @returns Rendered node measurements.
     */
    getNodes: () => measured,
  } as ReactFlowInstance
  click(required('button'))
  inside(
    fixtureValue(setViewport.mock.calls.at(-1))[0],
    { x: -324, y: -114, width: 748, height: 668 },
    [256, 170, 1424, 830],
  )
  act(() => current.bindings.locateNetworkMembers(['a']))
  expect(current.workspace.canReturn).toBe(true)
  act(() => current.workspace.returnView())
  expect(setViewport).toHaveBeenLastCalledWith(prior)
  expect(getViewport).toHaveBeenCalledOnce()
  expect(current.workspace.canReturn).toBe(false)
  expect(fitView).not.toHaveBeenCalled()
  expect(useCanvasStore.getState()).toBe(before)
})

it.each(['missing', 'hidden', 'unmeasured', 'frame', 'canvas', 'area'])(
  'falls back to workspace node fitting when browser geometry is incomplete: %s',
  failure => {
    mount(<Harness />)
    if (failure === 'missing') measured = measured.slice(0, 1)
    if (failure === 'hidden') measured[0] = { ...fixtureValue(measured[0]), hidden: true }
    if (failure === 'unmeasured') measured[0] = { ...fixtureValue(measured[0]), width: undefined }
    if (failure === 'frame') {
      measured[0] = {
        ...fixtureValue(measured[0]),
        parentNode: 'parent',
        positionAbsolute: { x: 1, y: 2 },
      }
      useCanvasStore.setState({ groups: [{ id: 'g', name: 'Group', nodeIds: ['a', 'b'] }] })
    }
    if (failure === 'canvas') required('.react-flow').remove()
    if (failure === 'area') geometry('.react-flow', 240, 70, 20, 100)
    click(required('button'))
    expect(fitView).toHaveBeenCalledExactlyOnceWith({ nodes: rendered, padding: 0.3, maxZoom: 1 })
    expect(setViewport).not.toHaveBeenCalled()
  },
)

it('uses render nodes beside different world-space overlays and resolves problem evidence before navigating', () => {
  const view = mount(<Harness />),
    first = current.bindings
  act(() => first.locateProblem({ nodeIds: ['discarded-evidence'] }))
  expect(resolve).toHaveBeenLastCalledWith({ nodeIds: ['discarded-evidence'] })
  expect(order).toEqual(['close', 'resolve', 'navigate'])
  const problemViewport = fixtureValue(setViewport.mock.calls.at(-1))[0]
  inside(problemViewport, { x: 10000, y: 100, width: 1300, height: 80 }, [576, 154, 1424, 834])
  const moved = rendered.map(node => ({
    ...node,
    position: { x: node.position.x + 9000, y: -300 },
  }))
  view.render(<Harness nodes={moved} />)
  expect(current.bindings.locateProblem).not.toBe(first.locateProblem)
  expect(current.bindings.locateBrowserMembers).not.toBe(first.locateBrowserMembers)
  expect(current.bindings.locateNetworkMembers).not.toBe(first.locateNetworkMembers)
  act(() => current.bindings.locateNetworkMembers(['a', 'b']))
  const networkViewport = fixtureValue(setViewport.mock.calls.at(-1))[0]
  inside(networkViewport, { x: 19000, y: -300, width: 1300, height: 80 }, [256, 154, 1024, 834])
  expect(fitView).not.toHaveBeenCalled()
  required('.canvas-notices').remove()
  act(() => current.bindings.locateProblem({}))
  required('[data-network-inspector]').remove()
  act(() => current.bindings.locateNetworkMembers(['b']))
  expect(fitView).toHaveBeenNthCalledWith(1, { nodes: rendered, padding: 0.3, maxZoom: 1 })
  expect(fitView).toHaveBeenNthCalledWith(2, { nodes: [rendered[1]], padding: 0.3, maxZoom: 1 })
})
