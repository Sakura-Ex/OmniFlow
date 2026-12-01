import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import type { EffectCallback } from 'react'
import type { ReactFlowInstance, Viewport } from 'reactflow'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { calculationDocumentKey } from '@/features/calculation/calculationSession'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { compatiblePropertySection, useWorkspace, workspaceSelection } from './useWorkspace'
import { useWorkspacePreferences } from './workspacePreferences'

const lifecycle = vi.hoisted(() => ({
  cleanups: [] as (() => void)[],
  effects: [] as EffectCallback[],
  layouts: [] as EffectCallback[],
}))
const isUpdater = vi.hoisted(
  () =>
    (value: unknown): value is (...args: unknown[]) => unknown =>
      typeof value === 'function',
)
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  /**
   * Pass through the callback without React memoization.
   * @param callback - Function passed to the mocked hook.
   * @returns Original callback supplied by the fixture.
   */
  useCallback: (callback: unknown) => callback,
  /**
   * Evaluate derived data for this invocation of the hook fixture.
   * @param factory - Function that computes the derived value.
   * @returns The current derived value.
   */
  useMemo: (factory: () => unknown) => factory(),
  /**
   * Model a React ref in the hook fixture.
   * @param current - Initial value for the ref.
   * @returns Ref containing the fixture's current value.
   */
  useRef: (current: unknown) => ({ current }),
  /**
   * Model React state in the controlled hook fixture.
   * @param initial - Initial value or factory for mocked state.
   * @returns Current state and a setter for the fixture.
   */
  useState: (initial: unknown) => [isUpdater(initial) ? initial() : initial, vi.fn()],
  /**
   * Record and run layout effects in the fixture lifecycle.
   * @param effect - React effect registered by the component.
   */
  useLayoutEffect: (effect: EffectCallback) => {
    lifecycle.layouts.push(effect)
    const cleanup = effect()
    if (cleanup) lifecycle.cleanups.push(cleanup)
  },
  /**
   * Provide effect registration in the mocked hooks.
   * @param effect - React effect registered by the component.
   */
  useEffect: (effect: EffectCallback) => {
    lifecycle.effects.push(effect)
    const cleanup = effect()
    if (cleanup) lifecycle.cleanups.push(cleanup)
  },
}))
vi.mock('./workspacePreferences', async original => {
  const module = await original<typeof import('./workspacePreferences')>()
  return {
    ...module,
    useWorkspacePreferences: Object.assign(
      () => module.useWorkspacePreferences.getState(),
      module.useWorkspacePreferences,
    ),
  }
})
vi.mock('@/features/canvas/canvas.store', async original => {
  const module = await original<typeof import('@/features/canvas/canvas.store')>()
  return {
    ...module,
    useCanvasStore: Object.assign(
      (selector: (state: ReturnType<typeof module.useCanvasStore.getState>) => unknown) =>
        selector(module.useCanvasStore.getState()),
      module.useCanvasStore,
    ),
  }
})

const initial = useCanvasStore.getState()
let narrow = false
beforeEach(() => {
  lifecycle.layouts.length = 0
  lifecycle.effects.length = 0
  narrow = false
  useCanvasStore.getState().resetCanvas()
  useCanvasStore.getState().setNodes([
    { id: 'a', type: 'sourceNode', position: { x: 15, y: 35 }, data: { ports: [] } },
    { id: 'b', type: 'targetNode', position: { x: 600, y: 200 }, data: { ports: [] } },
  ])
  useCanvasStore.setState({ calculationStatus: 'success', isDirty: false })
  useWorkspacePreferences.setState({ objects: true, properties: false })
  vi.stubGlobal('window', {
    /**
     * Return a media query result using the fixture's viewport state.
     * @returns Media query list with the configured match and mocked listeners.
     */
    matchMedia: () => ({
      matches: narrow,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  })
})
afterEach(() => {
  lifecycle.cleanups.splice(0).forEach(cleanup => cleanup())
  useCanvasStore.setState(initial, true)
  vi.unstubAllGlobals()
})

/**
 * Compute the calculation document key from current fixture state.
 * @returns Key for the current calculation document.
 */
const modelKey = () => {
  const canvas = useCanvasStore.getState()
  return calculationDocumentKey(
    canvas.nodes,
    canvas.edges,
    useRecipeStore.getState().recipes,
    canvas.networkConfiguration,
    useSettingsStore.getState().units,
  )
}

it('locates several objects and returns to the original actual view without changing the graph or selection', () => {
  const original: Viewport = { x: 46, y: -17, zoom: 0.65 }
  /**
   * Supply the viewport captured before navigation.
   * @returns Original viewport recorded by the fixture.
   */
  const getViewport = vi.fn(() => original)
  const fitView = vi.fn<(options: { nodes: Array<{ id: string }> }) => void>()
  const setViewport = vi.fn()
  const flow = { current: { getViewport, fitView, setViewport } as unknown as ReactFlowInstance }
  const canvas = useCanvasStore.getState()
  const before = captureDocument()
  const beforeKey = modelKey()
  const workspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow,
    /**
     * Invoke the proposed document action in the test guard.
     * @param action - Synchronous edit or selection action.
     * @returns {void}
     */
    request: action => action(),
    activate: vi.fn(),
  })
  workspace.locate('a')
  workspace.locate('b')
  workspace.locate('missing')
  workspace.returnView()
  expect(getViewport).toHaveBeenCalledOnce()
  expect(fitView).toHaveBeenCalledTimes(2)
  expect(setViewport).toHaveBeenCalledWith(original)
  expect(captureDocument()).toEqual(before)
  expect(modelKey()).toBe(beforeKey)
  expect(useCanvasStore.getState().calculationStatus).toBe('success')
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('selects independently of navigation and does not count selection order as a different target', () => {
  const canvas = useCanvasStore.getState()
  const before = captureDocument()
  const beforeKey = modelKey()
  const activate = vi.fn()
  const workspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow: { current: null },
    /**
     * Invoke the proposed document action in the test guard.
     * @param action - Synchronous edit or selection action.
     * @returns {void}
     */
    request: action => action(),
    activate,
  })
  workspace.select('b')
  expect(
    useCanvasStore
      .getState()
      .nodes.filter(node => node.selected)
      .map(node => node.id),
  ).toEqual(['b'])
  expect(activate).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(before)
  expect(modelKey()).toBe(beforeKey)
  const selected = canvas.nodes.map(node => ({ ...node, selected: true }))
  expect(workspaceSelection(selected, [])).toBe(workspaceSelection([...selected].reverse(), []))
})

it('locates fresh nodes with the current flow, preserving single and multi-node matching and padding', () => {
  const canvas = useCanvasStore.getState()
  const oldFit = vi.fn()
  const oldViewport = vi.fn()
  const flow = {
    current: { fitView: oldFit, getViewport: oldViewport } as unknown as ReactFlowInstance,
  }
  const workspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow,
    /**
     * Invoke the proposed document action in the test guard.
     * @param action - Synchronous edit or selection action.
     * @returns {void}
     */
    request: action => action(),
    activate: vi.fn(),
  })
  const freshNodes = canvas.nodes
    .map(node => ({ ...node, position: { x: node.position.x + 120, y: node.position.y } }))
    .reverse()
  const firstA = fixtureValue(freshNodes.find(node => node.id === 'a'))
  const repeatedA = { ...firstA, position: { x: 999, y: 999 } }
  useCanvasStore.setState({ nodes: [...freshNodes, repeatedA] })
  const fitView = vi.fn()
  /**
   * Supply a panned and zoomed viewport for the adapter.
   * @returns Fixture viewport before the command.
   */
  const getViewport = vi.fn(() => ({ x: 5, y: 6, zoom: 0.5 }))
  flow.current = { fitView, getViewport } as unknown as ReactFlowInstance

  workspace.locate('a')
  expect(fitView).toHaveBeenLastCalledWith({ nodes: [firstA], padding: 0.6, maxZoom: 1 })
  workspace.locateMany(['a', 'missing', 'b', 'a'])
  expect(fitView).toHaveBeenLastCalledWith({
    nodes: [...freshNodes, repeatedA],
    padding: 0.3,
    maxZoom: 1,
  })
  expect(oldFit).not.toHaveBeenCalled()
  expect(oldViewport).not.toHaveBeenCalled()
  expect(getViewport).toHaveBeenCalledOnce()
})

it('retains the first view across single, explicit and fitted navigation, then captures a new return view', () => {
  const canvas = useCanvasStore.getState()
  const original = { x: 30, y: -20, zoom: 0.6 }
  const later = { x: 200, y: 80, zoom: 0.9 }
  const override = { x: 70, y: 40, zoom: 0.8 }
  /**
   * Supply the original viewport for a restoration check.
   * @returns Original viewport recorded by the fixture.
   */
  const getViewport = vi.fn(() => original)
  const fitView = vi.fn()
  const setViewport = vi.fn()
  const flow = { current: { getViewport, fitView, setViewport } as unknown as ReactFlowInstance }
  const workspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow,
    /**
     * Invoke the proposed document action in the test guard.
     * @param action - Synchronous edit or selection action.
     * @returns {void}
     */
    request: action => action(),
    activate: vi.fn(),
  })
  workspace.locate('a')
  fitView.mockClear()
  getViewport.mockReturnValue(later)
  workspace.locateMany(['b'], override)
  expect(setViewport).toHaveBeenCalledExactlyOnceWith(override)
  expect(fitView).not.toHaveBeenCalled()
  workspace.locateMany(['a', 'b'])
  expect(getViewport).toHaveBeenCalledOnce()
  workspace.returnView()
  expect(setViewport).toHaveBeenLastCalledWith(original)
  workspace.returnView()
  expect(setViewport).toHaveBeenCalledTimes(2)
  workspace.locateMany(['a'], override)
  expect(getViewport).toHaveBeenCalledTimes(2)
  workspace.returnView()
  expect(setViewport).toHaveBeenLastCalledWith(later)
})

it('skips navigation without a flow or matching nodes and clears a return record even when flow disappears', () => {
  const canvas = useCanvasStore.getState()
  /**
   * Supply the current viewport without moving the canvas.
   * @returns Fixture viewport to capture.
   */
  const getViewport = vi.fn(() => ({ x: 10, y: 15, zoom: 0.7 }))
  const fitView = vi.fn()
  const setViewport = vi.fn()
  const instance = { getViewport, fitView, setViewport } as unknown as ReactFlowInstance
  const flow: { current: ReactFlowInstance | null } = { current: null }
  const workspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow,
    /**
     * Invoke the proposed document action in the test guard.
     * @param action - Synchronous edit or selection action.
     * @returns {void}
     */
    request: action => action(),
    activate: vi.fn(),
  })
  workspace.locate('a')
  workspace.locateMany(['a'], { x: 0, y: 0, zoom: 1 })
  flow.current = instance
  workspace.returnView()
  workspace.locate('missing')
  workspace.locateMany(['missing'], { x: 0, y: 0, zoom: 1 })
  workspace.locateMany([])
  workspace.returnView()
  expect(getViewport).not.toHaveBeenCalled()
  expect(fitView).not.toHaveBeenCalled()
  expect(setViewport).not.toHaveBeenCalled()
  workspace.locate('a')
  flow.current = null
  workspace.returnView()
  flow.current = instance
  workspace.returnView()
  expect(setViewport).not.toHaveBeenCalled()
})

it('shows one narrow-screen panel without dropping the property editor and guards switching to objects', () => {
  narrow = true
  useWorkspacePreferences.setState({ objects: true, properties: true })
  const canvas = useCanvasStore.getState()
  const requests: (() => void)[] = []
  const activate = vi.fn()
  useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow: { current: null },
    /**
     * Queue the action so the test can authorize it later.
     * @param action - Synchronous edit or selection action.
     * @returns Number of actions queued in the fixture.
     */
    request: action => requests.push(action),
    activate,
  })
  expect(useWorkspacePreferences.getState()).toMatchObject({ objects: false, properties: true })
  // A later render observes the responsive panel choice; opening objects must await its guard.
  const workspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow: { current: null },
    /**
     * Queue the action so the test can authorize it later.
     * @param action - Synchronous edit or selection action.
     * @returns Number of actions queued in the fixture.
     */
    request: action => requests.push(action),
    activate,
  })
  requests.length = 0
  workspace.toggleObjects()
  expect(useWorkspacePreferences.getState()).toMatchObject({ objects: false, properties: true })
  fixtureValue(requests[0])()
  expect(useWorkspacePreferences.getState()).toMatchObject({ objects: true, properties: false })
  expect(activate).toHaveBeenCalledWith(null, 'boundaries')
})

it('focuses only an explicitly accepted editor and restores its original external trigger', () => {
  /** Minimal DOM focus target for the guarded navigation contract. */
  class Element {
    isConnected = true
    focus = vi.fn(() => {
      documentStub.activeElement = this
    })
    insidePanel: boolean
    focusable: boolean
    /** Record whether this trigger belongs to the property editor.
     * @param insidePanel - Whether the element is inside the editor.
     * @param focusable - Whether this is an interactive trigger rather than the body.
     */
    constructor(insidePanel = false, focusable = true) {
      this.insidePanel = insidePanel
      this.focusable = focusable
    }
    /** Resolve the only ancestor queried by the navigation hook.
     * @returns Editor ancestry, or no matching parent.
     */
    closest() {
      return this.insidePanel ? this : null
    }
    /** Identify a meaningful focus origin.
     * @returns Whether the element matches an interactive selector.
     */
    matches() {
      return this.focusable
    }
  }
  const trigger = new Element()
  const field = new Element(true)
  const tab = new Element(true)
  const fallback = new Element()
  const panel = {
    /**
     * Resolve the field within the workspace properties panel.
     * @param selector - Selector issued by the focus action.
     * @returns Fixture field for a nonempty selector, or null.
     */
    querySelector: vi.fn((selector: string) => (selector ? field : null)),
    focus: vi.fn(),
  }
  const documentStub = {
    activeElement: trigger,
    /**
     * Resolve the workspace panel or its fallback focus target.
     * @param selector - Selector issued against the document.
     * @returns Toggle for the fallback selector, otherwise the panel.
     */
    querySelector: vi.fn((selector: string) =>
      selector === '[data-workspace-properties-toggle]' ? fallback : panel,
    ),
  }
  const frames: (() => void)[] = []
  vi.stubGlobal('HTMLElement', Element)
  vi.stubGlobal('document', documentStub)
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    frames.push(callback)
    return frames.length
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const requests: (() => void)[] = []
  const canvas = useCanvasStore.getState()
  const workspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow: { current: null },
    /**
     * Queue the action so the test can authorize it later.
     * @param action - Synchronous edit or selection action.
     * @returns Number of actions queued in the fixture.
     */
    request: action => requests.push(action),
    activate: vi.fn(),
  })
  /** Replay workspace layouts after accepting a pending navigation. */
  const renderAcceptedNavigation = () => {
    lifecycle.layouts.forEach(effect => {
      const cleanup = effect()
      if (cleanup) lifecycle.cleanups.push(cleanup)
    })
    frames.splice(0).forEach(frame => frame())
  }
  workspace.openProperties('a', 'resources')
  renderAcceptedNavigation()
  expect(field.focus).not.toHaveBeenCalled()
  fixtureValue(requests.shift())()
  renderAcceptedNavigation()
  expect(field.focus).toHaveBeenCalledOnce()
  expect(field.focus).toHaveBeenCalledWith({ preventScroll: true })
  expect(fixtureValue(panel.querySelector.mock.calls[0])[0]).toContain(':not([role="combobox"])')

  // Explicit in-panel tab switches focus the new form but do not replace the origin.
  documentStub.activeElement = tab
  workspace.openProperties('a', 'boundaries')
  fixtureValue(requests.shift())()
  renderAcceptedNavigation()
  expect(field.focus).toHaveBeenCalledTimes(2)
  workspace.select('b')
  fixtureValue(requests.shift())()
  renderAcceptedNavigation()
  expect(field.focus).toHaveBeenCalledTimes(2)
  workspace.closeProperties()
  expect(trigger.focus).not.toHaveBeenCalled()
  fixtureValue(requests.shift())()
  renderAcceptedNavigation()
  expect(trigger.focus).toHaveBeenCalledWith({ preventScroll: true })
  expect(tab.focus).not.toHaveBeenCalled()

  // A pointer click may leave the body active; closing must reach a real control.
  documentStub.activeElement = new Element(false, false)
  workspace.openProperties('a')
  fixtureValue(requests.shift())()
  renderAcceptedNavigation()
  workspace.closeProperties()
  fixtureValue(requests.shift())()
  renderAcceptedNavigation()
  expect(fallback.focus).toHaveBeenCalledWith({ preventScroll: true })
  expect(documentStub.activeElement).toBe(fallback)

  // The originally captured node button may be removed while browsing another node.
  documentStub.activeElement = trigger
  workspace.openProperties('b')
  fixtureValue(requests.shift())()
  renderAcceptedNavigation()
  trigger.isConnected = false
  workspace.closeProperties()
  fixtureValue(requests.shift())()
  renderAcceptedNavigation()
  expect(documentStub.activeElement).toBe(fallback)
})

it('preserves the explicit tab when selection follows another machine, behind the draft guard', () => {
  vi.stubGlobal(
    'HTMLElement',
    /** Model the browser element constructor for workspace focus checks. */
    function MockHTMLElement() {},
  )
  vi.stubGlobal('document', { activeElement: null })
  useCanvasStore.getState().setNodes([
    { id: 'a', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} },
    { id: 'b', type: 'recipeNode', selected: true, position: { x: 100, y: 0 }, data: {} },
  ])
  useWorkspacePreferences.setState({ properties: true })
  const requests: (() => void)[] = []
  const activate = vi.fn()
  const workspace = useWorkspace({
    nodes: useCanvasStore.getState().nodes,
    edges: [],
    flow: { current: null },
    /**
     * Queue the action so the test can authorize it later.
     * @param action - Synchronous edit or selection action.
     * @returns Number of actions queued in the fixture.
     */
    request: action => requests.push(action),
    activate,
  })
  requests.length = 0
  workspace.openProperties('a', 'recipe')
  fixtureValue(requests.shift())()
  activate.mockClear()
  lifecycle.effects.forEach(effect => effect())
  expect(activate).not.toHaveBeenCalled()
  fixtureValue(requests.shift())()
  expect(activate).toHaveBeenCalledWith('b', 'recipe')
  expect(
    useCanvasStore
      .getState()
      .nodes.filter(node => node.selected)
      .map(node => node.id),
  ).toEqual(['b'])

  // A generic panel reopening also preserves the explicitly chosen tab.
  workspace.openProperties('b')
  fixtureValue(requests.shift())()
  expect(activate).toHaveBeenLastCalledWith('b', 'recipe')
})

it('retains compatible machine and endpoint tabs and falls back for incompatible selections', () => {
  expect(compatiblePropertySection('recipe', 'recipeNode')).toBe('recipe')
  expect(compatiblePropertySection('resources', 'sourceNode')).toBe('resources')
  expect(compatiblePropertySection('resources', 'targetNode')).toBe('resources')
  expect(compatiblePropertySection('recipe', 'sourceNode')).toBe('boundaries')
  expect(compatiblePropertySection('resources', 'recipeNode')).toBe('boundaries')
  expect(compatiblePropertySection('recipe', undefined)).toBe('boundaries')
  expect(compatiblePropertySection('recipe', 'splitterNode')).toBe('boundaries')
})

it('guards whole-group selection and locates every member without mutating the document', () => {
  const canvas = useCanvasStore.getState()
  canvas.setGroups([{ id: 'group', name: 'Area', nodeIds: ['a', 'b'] }])
  const before = captureDocument(),
    beforeKey = modelKey()
  const requests: (() => void)[] = []
  const fitView = vi.fn<(options: { nodes: Array<{ id: string }> }) => void>(),
    setViewport = vi.fn()
  const original = { x: 25, y: 30, zoom: 0.5 }
  const flow = {
    current: {
      fitView,
      setViewport,
      /**
       * Read the viewport captured for the navigation test.
       * @returns Saved viewport coordinates and zoom.
       */
      getViewport: () => original,
    } as unknown as ReactFlowInstance,
  }
  const workspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow,
    /**
     * Queue the action so the test can authorize it later.
     * @param action - Synchronous edit or selection action.
     * @returns Number of actions queued in the fixture.
     */
    request: action => requests.push(action),
    activate: vi.fn(),
  })
  workspace.selectMany(['a', 'b'])
  expect(useCanvasStore.getState().nodes.some(node => node.selected)).toBe(false)
  fixtureValue(requests.shift())()
  expect(useCanvasStore.getState().nodes.every(node => node.selected)).toBe(true)
  workspace.locateMany(['a', 'b'])
  expect(fitView.mock.calls[0]?.[0].nodes.map((node: { id: string }) => node.id)).toEqual([
    'a',
    'b',
  ])
  workspace.returnView()
  expect(setViewport).toHaveBeenCalledWith(original)
  expect(captureDocument()).toEqual(before)
  expect(modelKey()).toBe(beforeKey)
})
