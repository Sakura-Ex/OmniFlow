// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react'
import { mount, eventually } from '../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../fixtures/assertions'
import { runAuthorizedDocumentOperation } from './authorizedDocumentOperation'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { useDocumentSession } from './useDocumentSession'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { saveDocumentRecovery } from '@/features/file-io/documentRecovery'
import { applyDocumentSnapshot } from '@/features/file-io/replaceDocument'
import { createHistory } from '@/common/utils/history'
import { normalizeCanvasNode } from '@/features/canvas/canvas.validators'
import { useFileIO } from '@/features/file-io/hooks/useFileIO'
import { createEditorGuard } from '@/app/workspace/editorGuard'
import * as recoveryModule from './recoveryWriter'
import * as codec from '@/features/file-io/compactDocument'

vi.mock('@/features/file-io/documentRecovery', () => ({ saveDocumentRecovery: vi.fn() }))

/** Mount the session with React-owned effects and expose its latest rendered state.
 * @param strict - Exercise React's development effect replay when enabled.
 * @param observeNodes - Rerender on each renderer node update as App does.
 * @returns The current hook result and real root teardown.
 */
function mountSession(strict = false, observeNodes = false) {
  let current: ReturnType<typeof useDocumentSession> | undefined
  /** Render the real session hook.
   * @returns No visible content.
   */
  function Harness() {
    // App subscribes to renderer nodes and rerenders on each drag frame.
    useCanvasStore(state => (observeNodes ? state.nodes : null))
    current = useDocumentSession()
    return null
  }
  const child = createElement(Harness)
  const view = mount(strict ? createElement(StrictMode, null, child) : child)
  return {
    /**
     * Read the current rendered document session.
     * @returns Current session fixture.
     */
    get session() {
      return fixtureValue(current)
    },
    unmount: view.unmount,
  }
}

const initialCanvas = useCanvasStore.getState()
const initialRecipes = useRecipeStore.getState()
const initialSettings = useSettingsStore.getState()
const initialRegistry = useGlobalResourceTable.getState()
const initialDisplay = useNodeDisplayStore.getState()
/**
 * Decline the replacement confirmation.
 * @returns False to keep the active document.
 */
const confirm = vi.fn(() => false)

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(saveDocumentRecovery).mockReset().mockResolvedValue('saved')
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  useNodeDisplayStore.setState({ mode: 'compact' })
  confirm.mockReset().mockReturnValue(false)
  vi.spyOn(window, 'confirm').mockImplementation(confirm)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  useCanvasStore.setState(initialCanvas, true)
  useRecipeStore.setState(initialRecipes, true)
  useSettingsStore.setState(initialSettings, true)
  useGlobalResourceTable.setState(initialRegistry, true)
  useNodeDisplayStore.setState(initialDisplay, true)
})

it('keeps a captured dirty action across reset and notifies only when its current value changes', () => {
  const { setDirty, resetCanvas } = useCanvasStore.getState()
  const notified = vi.fn()
  const stop = useCanvasStore.subscribe(notified)
  try {
    const before = useCanvasStore.getState()
    setDirty(false)
    expect(useCanvasStore.getState()).toBe(before)
    expect(notified).not.toHaveBeenCalled()
    setDirty(true)
    const dirty = useCanvasStore.getState()
    expect(dirty).toEqual({ ...before, isDirty: true })
    setDirty(true)
    expect(useCanvasStore.getState()).toBe(dirty)
    expect(notified).toHaveBeenCalledOnce()
    resetCanvas()
    const reset = useCanvasStore.getState()
    expect(reset.setDirty).toBe(setDirty)
    notified.mockClear()
    setDirty(false)
    expect(useCanvasStore.getState()).toBe(reset)
    expect(notified).not.toHaveBeenCalled()
    setDirty(true)
    setDirty(false)
    const clean = useCanvasStore.getState()
    expect(clean).toEqual(reset)
    expect(clean.nodes).toBe(reset.nodes)
    expect(clean.networkConfiguration).toBe(reset.networkConfiguration)
    setDirty(false)
    expect(useCanvasStore.getState()).toBe(clean)
    expect(notified).toHaveBeenCalledTimes(2)
  } finally {
    stop()
  }
})

it('settles synchronous dirty notifications that edit the graph and mark the final document saved', async () => {
  const { session } = mountSession()
  const notifications: [string, boolean][] = []
  let edited = false
  const stop = useCanvasStore.subscribe(state => {
    notifications.push([state.nodes[0]?.id ?? 'empty', state.isDirty])
    if (edited || !state.isDirty) return
    edited = true
    useCanvasStore
      .getState()
      .setNodes([
        { id: 'nested', type: 'sourceNode', position: { x: 1, y: 2 }, data: { ports: [] } },
      ])
    session.markSaved(captureDocument())
  })
  try {
    act(() => useSettingsStore.getState().setTps(initialSettings.tps + 1))
    expect(notifications).toEqual([
      ['empty', true],
      ['nested', true],
      ['nested', false],
    ])
    expect(useCanvasStore.getState().isDirty).toBe(false)
    const saved = captureDocument()
    expect(saved.ui.nodes.map(node => node.id)).toEqual(['nested'])
    expect(session.confirmReplace()).toBe(true)
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(saveDocumentRecovery).toHaveBeenCalledOnce()
    expect(fixtureValue(vi.mocked(saveDocumentRecovery).mock.calls[0])[0].document).toEqual(saved)
    expect(notifications).toHaveLength(3)
  } finally {
    stop()
  }
})

it.each([false, true])(
  'compares dirty after real recovery observation from an initial %s value',
  initialDirty => {
    useCanvasStore.getState().setDirty(initialDirty)
    const createWriter = recoveryModule.createRecoveryWriter
    vi.spyOn(recoveryModule, 'createRecoveryWriter').mockImplementation((...args) => {
      const writer = createWriter(...args)
      const observe = writer.observe.bind(writer)
      vi.spyOn(writer, 'observe').mockImplementation(captured => {
        expect(captured.document).toEqual(captureDocument())
        observe(captured)
        // Initial observation precedes subscription installation, so the outer update must reconcile this write.
        useCanvasStore.getState().setDirty(!initialDirty)
      })
      return writer
    })
    const notifications: boolean[] = []
    const stop = useCanvasStore.subscribe(state => notifications.push(state.isDirty))
    try {
      const { session } = mountSession()
      expect(useCanvasStore.getState().isDirty).toBe(false)
      expect(notifications).toEqual(initialDirty ? [false] : [true, false])
      expect(session.confirmReplace()).toBe(true)
    } finally {
      stop()
    }
  },
)

it('protects departure only while persisted document content differs from the saved baseline', () => {
  const { session } = mountSession()
  const leave = new Event('beforeunload', { cancelable: true })
  const preventDefault = vi.spyOn(leave, 'preventDefault')
  const returnValue = vi.spyOn(leave, 'returnValue', 'set')
  expect(session.confirmReplace()).toBe(true)
  expect(confirm).not.toHaveBeenCalled()
  window.dispatchEvent(leave)
  expect(preventDefault).not.toHaveBeenCalled()
  expect(leave.defaultPrevented).toBe(false)
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  const dirtyDocument = captureDocument()
  expect(session.confirmReplace()).toBe(false)
  expect(confirm).toHaveBeenCalledOnce()
  expect(captureDocument()).toEqual(dirtyDocument)
  window.dispatchEvent(leave)
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(leave.defaultPrevented).toBe(true)
  expect(returnValue).toHaveBeenCalledWith('')
  session.markSaved(dirtyDocument)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(session.confirmReplace()).toBe(true)
  expect(confirm).toHaveBeenCalledOnce()
})

it('subscribes to every document owner while ignoring derived-only canvas changes', () => {
  const { session } = mountSession()
  useCanvasStore.setState({ calculationStatus: 'success', systemInputs: { ore: 10 } })
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useRecipeStore.getState().setRecipe('r', {
    recipe_id: 'r',
    machine_name: 'Unsaved recipe',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 1,
    inputs: [],
    outputs: [],
    metadata: {},
  })
  // Recipe and canvas stores notify separately during an add transaction.
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useCanvasStore
    .getState()
    .setNodes([{ id: 'r', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }])
  expect(useCanvasStore.getState().isDirty).toBe(true)
  session.markSaved(captureDocument())
  useGlobalResourceTable.getState().addCategory({
    id: 'session-custom',
    displayName: 'Custom',
    base_unit: 'session-widget',
    themeColor: 'blue',
    preferred_time_base: 'rate_per_sec',
  })
  expect(useCanvasStore.getState().isDirty).toBe(true)
  session.markSaved(captureDocument())
  useCanvasStore.getState().setNetworkConfiguration({
    ...useCanvasStore.getState().networkConfiguration,
    machines: { r: { installed: 2, operatingUpper: null } },
  })
  expect(useCanvasStore.getState().isDirty).toBe(true)
})

it('tracks and recovers recipe-owner edits to an attached recipe node', async () => {
  useRecipeStore.getState().setRecipe('recipe-owner', {
    recipe_id: 'recipe-owner',
    machine_name: 'Saved recipe',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 1,
    inputs: [],
    outputs: [],
    metadata: {},
  })
  useCanvasStore
    .getState()
    .setNodes([{ id: 'recipe-owner', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }])
  const { session } = mountSession()
  const saved = captureDocument()
  session.markSaved(saved)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).not.toHaveBeenCalled()

  // Only the recipe owner changes; no canvas notification may stand in for its subscription.
  act(() =>
    useRecipeStore.getState().updateRecipe('recipe-owner', { machine_name: 'Edited recipe' }),
  )
  expect(useCanvasStore.getState().isDirty).toBe(true)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  const recovery = fixtureValue(vi.mocked(saveDocumentRecovery).mock.calls[0])[0]
  expect(recovery.document.domain.recipes['recipe-owner']).toEqual({
    ...fixtureValue(saved.domain.recipes['recipe-owner']),
    machine_name: 'Edited recipe',
  })
  expect(recovery.document).toEqual(captureDocument())
  expect(fixtureValue(saved.domain.recipes['recipe-owner']).machine_name).toBe('Saved recipe')
  expect(useCanvasStore.getState().isDirty).toBe(true)
})

it('defers full document capture and recovery until node dragging ends', async () => {
  const { applyNodeChanges, setNodes } = useCanvasStore.getState()
  setNodes([
    { id: 'drag-target', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } },
  ])
  const encode = vi.spyOn(codec, 'encodeCanvasDocument')
  const createWriter = recoveryModule.createRecoveryWriter
  let writer!: ReturnType<typeof createWriter>
  vi.spyOn(recoveryModule, 'createRecoveryWriter').mockImplementation((...args) => {
    writer = createWriter(...args)
    return writer
  })
  const { session } = mountSession(false, true)
  const observe = vi.spyOn(writer, 'observe')
  encode.mockClear()
  const createdAt = new Date().toISOString()
  for (let frame = 1; frame <= 60; frame++) {
    act(() =>
      applyNodeChanges([
        { type: 'position', id: 'drag-target', position: { x: frame, y: 0 }, dragging: true },
      ]),
    )
    expect(useCanvasStore.getState().nodes[0]?.position.x).toBe(frame)
  }
  expect(useCanvasStore.getState().isDirty).toBe(true)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  expect(encode).not.toHaveBeenCalled()
  expect(observe).not.toHaveBeenCalled()
  act(() => applyNodeChanges([{ type: 'position', id: 'drag-target', dragging: false }]))
  expect(encode).toHaveBeenCalledOnce()
  const settled = captureDocument()
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  const recovery = fixtureValue(vi.mocked(saveDocumentRecovery).mock.calls[0])[0]
  expect(recovery.id).toMatch(/\S/)
  expect(vi.mocked(saveDocumentRecovery).mock.calls.map(([record]) => record)).toEqual([
    {
      id: recovery.id,
      createdAt,
      updatedAt: new Date().toISOString(),
      reason: 'automatic',
      revision: 1,
      document: settled,
    },
  ])
  expect(
    vi
      .mocked(saveDocumentRecovery)
      .mock.calls.map(([record]) =>
        record.document.ui.nodes.map(({ id, position }) => ({ id, position })),
      ),
  ).toEqual([[{ id: 'drag-target', position: { x: 60, y: 0 } }]])
  expect(session.confirmReplace()).toBe(false)
})

it.each([
  { retry: false, finalX: 40 },
  { retry: false, finalX: 0 },
  { retry: true, finalX: 0 },
])(
  'recovers the settled drag at x=$finalX with a pending write or retry=$retry',
  async ({ retry, finalX }) => {
    const { setNodes } = useCanvasStore.getState()
    const node = { id: 'pending-drag', type: 'sourceNode' as const, data: { ports: [] } }
    setNodes([{ ...node, position: { x: 0, y: 0 } }])
    const view = mountSession()
    const save = vi.mocked(saveDocumentRecovery)
    if (retry) save.mockRejectedValueOnce(new Error('storage unavailable'))
    useSettingsStore.getState().setTps(initialSettings.tps + 1)
    await act(() => vi.advanceTimersByTimeAsync(retry ? 1000 : 500))
    if (retry) {
      expect(view.session.recoveryError).toBe('storage unavailable')
      save.mockClear()
    }
    setNodes([{ ...node, position: { x: 20, y: 0 }, dragging: true }])
    if (retry) act(() => view.session.retryRecovery())
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(save).not.toHaveBeenCalled()
    setNodes([{ ...node, position: { x: finalX, y: 0 }, dragging: false }])
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(save).toHaveBeenCalledOnce()
    expect(fixtureValue(save.mock.calls[0])[0].document).toEqual(captureDocument())
    expect(view.session.recoveryError).toBeNull()
  },
)

it('does not clear newer edits when an earlier captured save finishes', () => {
  const { session } = mountSession()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  const savedSnapshot = captureDocument()
  useSettingsStore.getState().setTps(initialSettings.tps + 2)
  session.markSaved(savedSnapshot)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  expect(session.confirmReplace()).toBe(false)
})

it('tracks display preferences in saved identity and document history without invalidating retained results', () => {
  const { session } = mountSession()
  useCanvasStore.setState({ calculationStatus: 'success', systemInputs: { ore: 10 } })
  const modelBefore = captureDocumentSnapshot({
    ...useCanvasStore.getState(),
    nodes: [],
    edges: [],
  })
  const canvasBefore = useCanvasStore.getState()
  useNodeDisplayStore.getState().selectMode('detailed')
  expect(useCanvasStore.getState()).toEqual({ ...canvasBefore, isDirty: true })
  expect(captureDocumentSnapshot({ ...useCanvasStore.getState(), nodes: [], edges: [] })).toEqual({
    ...modelBefore,
    nodeDisplayMode: 'detailed',
  })
  session.markSaved(captureDocument())
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useNodeDisplayStore.getState().selectMode('standard')
  restoreSnapshot(modelBefore)
  expect(useNodeDisplayStore.getState().mode).toBe(modelBefore.nodeDisplayMode)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  useNodeDisplayStore.getState().selectMode('detailed')
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('removes leave listeners and document subscriptions when the session ends', async () => {
  useRecipeStore.getState().setRecipe('after-unmount', {
    recipe_id: 'after-unmount',
    machine_name: 'Mounted',
    system: 'custom',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 1,
    inputs: [],
    outputs: [],
    metadata: {},
  })
  useCanvasStore
    .getState()
    .setNodes([{ id: 'after-unmount', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }])
  const { session, unmount } = mountSession()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  const mountedLeave = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(mountedLeave)
  expect(mountedLeave.defaultPrevented).toBe(true)
  session.markSaved(captureDocument())
  useSettingsStore.getState().setTps(initialSettings.tps + 2)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  unmount()
  // Leave a pending recovery write at teardown, then change each document owner
  // independently so a leaked subscription cannot hide behind an already dirty flag.
  useCanvasStore.setState({ isDirty: false })
  const leave = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(leave)
  expect(leave.defaultPrevented).toBe(false)
  useSettingsStore.getState().setTps(initialSettings.tps + 3)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useCanvasStore
    .getState()
    .setNodes([{ id: 'after-unmount', type: 'recipeNode', position: { x: 1, y: 0 }, data: {} }])
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useRecipeStore.getState().updateRecipe('after-unmount', { machine_name: 'Detached' })
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useGlobalResourceTable.getState().addCategory({
    id: 'detached',
    displayName: 'Detached',
    base_unit: 'detached-widget',
    themeColor: 'blue',
    preferred_time_base: 'rate_per_sec',
  })
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useNodeDisplayStore.getState().selectMode('detailed')
  expect(useCanvasStore.getState().isDirty).toBe(false)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
})

it('changes document identity on replacement and disposal, independently of edits and saves', () => {
  const { session, unmount } = mountSession()
  const original = session.getDocumentIdentity()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  session.markSaved(captureDocument())
  expect(session.getDocumentIdentity()).toBe(original)
  session.markOpened()
  const replacement = session.getDocumentIdentity()
  expect(replacement).not.toBe(original)
  unmount()
  expect(session.getDocumentIdentity()).not.toBe(replacement)
})

it('recovers applied inputs without acknowledging the normal save baseline', async () => {
  const { session } = mountSession()
  const saved = captureDocument()
  useCanvasStore.setState({ calculationStatus: 'success', systemInputs: { ore: 10 } })
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  expect(fixtureValue(vi.mocked(saveDocumentRecovery).mock.calls[0])[0].document).toEqual(
    captureDocument(),
  )
  expect(useCanvasStore.getState().isDirty).toBe(true)
  expect(session.confirmReplace()).toBe(false)
  useSettingsStore.getState().setTps(saved.environment.ticksPerSecond)
  // Normal save identity is still the original captured input, independently of recovery.
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('writes only the stable graph after owner notifications and cancels writes on replacement', async () => {
  const { session } = mountSession()
  const before = captureDocument()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  useSettingsStore.getState().setTps(before.environment.ticksPerSecond)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  session.markOpened()
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  useSettingsStore.getState().setTps(initialSettings.tps + 2)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(fixtureValue(vi.mocked(saveDocumentRecovery).mock.calls[0])[0].document).toEqual(
    captureDocument(),
  )
})

it('recovers a whole-document edit and its undo in the same session without acknowledging a save', async () => {
  const { session } = mountSession()
  const identity = session.getDocumentIdentity()
  /**
   * Capture the active canvas for the dirty state regression.
   * @returns Current document snapshot.
   */
  const capture = () => captureDocumentSnapshot(useCanvasStore.getState())
  const history = createHistory({
    capture,
    /**
     * Restore the captured test state.
     * @param snapshot - Fixture state to load or restore.
     */
    restore: snapshot => {
      restoreSnapshot(snapshot)
      useCanvasStore.getState().setNodes(snapshot.nodes)
      useCanvasStore.getState().setEdges(snapshot.edges)
    },
  })
  const before = captureDocument(),
    candidate = structuredClone(before)
  candidate.environment.ticksPerSecond += 1
  // Scenario and recovery application share this production transaction; neither opens a file.
  applyDocumentSnapshot(candidate, history.commit, {
    setNodes: useCanvasStore.getState().setNodes,
    setEdges: useCanvasStore.getState().setEdges,
    normalizeCanvasNode,
    resetSystemStats: useCanvasStore.getState().invalidateCalculation,
  })
  session.invalidateDocumentIdentity()
  expect(session.getDocumentIdentity()).not.toBe(identity)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(fixtureValue(vi.mocked(saveDocumentRecovery).mock.calls[0])[0].document).toEqual(candidate)
  history.undo()
  await act(() => vi.advanceTimersByTimeAsync(1000))
  const records = vi.mocked(saveDocumentRecovery).mock.calls.map(([record]) => record)
  expect(records).toHaveLength(2)
  expect(fixtureValue(records[1]).id).toBe(fixtureValue(records[0]).id)
  expect(fixtureValue(records[1]).document).toEqual(before)
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('recovers a cleared document even when no further edit follows', async () => {
  useCanvasStore
    .getState()
    .setNodes([{ id: 'saved', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } }])
  const { session } = mountSession()
  const identity = session.getDocumentIdentity()
  useCanvasStore.getState().clearAll()
  session.invalidateDocumentIdentity()
  expect(session.getDocumentIdentity()).not.toBe(identity)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  expect(fixtureValue(vi.mocked(saveDocumentRecovery).mock.calls[0])[0].document).toEqual(
    captureDocument(),
  )
  expect(useCanvasStore.getState().isDirty).toBe(true)
  expect(session.confirmReplace()).toBe(false)
})

it.each(['save', 'discard', 'cancel', 'failed'] as const)(
  'protects the file-save baseline while resolving a draft: %s',
  async decision => {
    const { session } = mountSession()
    const guard = createEditorGuard()
    const storage = { setItem: vi.fn<(key: string, value: string) => void>() }
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('alert', vi.fn())
    const before = captureDocument()
    let file: ReturnType<typeof useFileIO> | undefined
    /** Mount the real file hook using this session's saved baseline.
     * @returns No visible content.
     */
    function FileHarness() {
      file = useFileIO({
        storageKey: 'document',
        fileInputRef: { current: null },
        nodesRef: { current: [] },
        edgesRef: { current: [] },
        setNodes: useCanvasStore.getState().setNodes,
        setEdges: useCanvasStore.getState().setEdges,
        normalizeCanvasNode,
        resetSystemStats: useCanvasStore.getState().invalidateCalculation,
        /**
         * Run a synchronous edit through the test commit binding.
         * @param action - Synchronous edit or selection action.
         * @returns {void}
         */
        commitEdit: action => action(),
        confirmReplace: session.confirmReplace,
        onLoaded: vi.fn(),
        onSaved: session.markSaved,
        getDocumentIdentity: session.getDocumentIdentity,
        requestDocumentEdit: guard.request,
        /**
         * Run the operation through the test document guard.
         * @param operation - Operation submitted by the fixture.
         * @returns Promise for the committed or cancelled outcome.
         */
        runDocumentOperation: operation => runAuthorizedDocumentOperation(guard.request, operation),
      })
      return null
    }
    mount(createElement(FileHarness))
    const operations = fixtureValue(file)
    const discard = vi.fn()
    guard.register({
      dirty: true,
      discard,
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Whether the fixture accepts the draft save.
       */
      save: () => {
        if (decision === 'failed') return false
        useSettingsStore.getState().setTps(before.environment.ticksPerSecond + 1)
        return true
      },
    })
    // The application's ordinary Save command resolves the editor before capturing its snapshot.
    act(() => {
      guard.request(() => {
        void operations.handleSaveCanvas()
      })
    })
    expect(storage.setItem).not.toHaveBeenCalled()
    if (decision === 'save' || decision === 'failed') await act(() => guard.save())
    else act(() => guard[decision]())
    if (decision === 'save' || decision === 'discard') {
      expect(storage.setItem).toHaveBeenCalledOnce()
      expect(JSON.parse(fixtureValue(storage.setItem.mock.calls[0])[1])).toEqual(captureDocument())
      expect(captureDocument().environment.ticksPerSecond).toBe(
        before.environment.ticksPerSecond + (decision === 'save' ? 1 : 0),
      )
      expect(useCanvasStore.getState().isDirty).toBe(false)
    } else {
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(discard).not.toHaveBeenCalled()
      expect(guard.hasDraft()).toBe(true)
    }
  },
)

it('recreates recovery after the StrictMode effect cleanup and setup cycle', async () => {
  const added = vi.spyOn(window, 'addEventListener')
  const removed = vi.spyOn(window, 'removeEventListener')
  const view = mountSession(true)
  const listeners = added.mock.calls.filter(([name]) => name === 'beforeunload')
  expect(listeners).toHaveLength(2)
  expect(removed).toHaveBeenCalledWith('beforeunload', fixtureValue(listeners[0])[1])
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  expect(fixtureValue(vi.mocked(saveDocumentRecovery).mock.calls[0])[0].document).toEqual(
    captureDocument(),
  )
  // A failed write must reach React state and retry must clear it after rerender.
  vi.mocked(saveDocumentRecovery).mockRejectedValueOnce(new Error('Recovery storage unavailable'))
  useSettingsStore.getState().setTps(initialSettings.tps + 2)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  await eventually(() => expect(view.session.recoveryError).toBe('Recovery storage unavailable'))
  act(() => view.session.retryRecovery())
  await eventually(() => expect(view.session.recoveryError).toBeNull())
  expect(saveDocumentRecovery).toHaveBeenCalledTimes(3)
  view.unmount()
  expect(removed).toHaveBeenCalledWith('beforeunload', fixtureValue(listeners[1])[1])
})
