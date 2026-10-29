import { runAuthorizedDocumentOperation } from './authorizedDocumentOperation'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { useDocumentSession as createDocumentSession } from './useDocumentSession'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { captureSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { saveDocumentRecovery } from '@/features/file-io/documentRecovery'
import { applyDocumentSnapshot } from '@/features/file-io/replaceDocument'
import { createHistory } from '@/common/utils/history'
import { normalizeCanvasNode } from '@/features/canvas/canvas.validators'
import { useFileIO } from '@/features/file-io/hooks/useFileIO'
import { createEditorGuard } from '@/app/workspace/editorGuard'

const lifecycle = vi.hoisted(() => ({ cleanups: [] as (() => void)[], setups: [] as (() => (() => void))[] }))
vi.mock('@/features/file-io/documentRecovery', () => ({ saveDocumentRecovery: vi.fn(async () => 'saved') }))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
  useState: (initialize: unknown) => [typeof initialize === 'function' ? initialize() : initialize, vi.fn()],
  useEffect: (effect: () => (() => void)) => { lifecycle.setups.push(effect); lifecycle.cleanups.push(effect()) },
}))

const initialCanvas = useCanvasStore.getState()
const initialRecipes = useRecipeStore.getState()
const initialSettings = useSettingsStore.getState()
const initialRegistry = useGlobalResourceTable.getState()
const events = new Map<string, (event: unknown) => void>()
const confirm = vi.fn(() => false)

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(saveDocumentRecovery).mockClear()
  lifecycle.setups.length = 0
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  useNodeDisplayStore.setState({ mode: 'compact' })
  events.clear()
  confirm.mockReset().mockReturnValue(false)
  vi.stubGlobal('window', {
    confirm,
    addEventListener: (name: string, listener: (event: unknown) => void) => events.set(name, listener),
    removeEventListener: (name: string) => events.delete(name),
  })
})
afterEach(() => {
  lifecycle.cleanups.splice(0).forEach(cleanup => cleanup())
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useCanvasStore.setState(initialCanvas, true)
  useRecipeStore.setState(initialRecipes, true)
  useSettingsStore.setState(initialSettings, true)
  useGlobalResourceTable.setState(initialRegistry, true)
})

it('protects departure only while persisted document content differs from the saved baseline', () => {
  const session = createDocumentSession()
  const leave = { preventDefault: vi.fn(), returnValue: undefined as string | undefined }
  expect(session.confirmReplace()).toBe(true)
  expect(confirm).not.toHaveBeenCalled()
  events.get('beforeunload')!(leave)
  expect(leave.preventDefault).not.toHaveBeenCalled()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  const dirtyDocument = captureDocument()
  expect(session.confirmReplace()).toBe(false)
  expect(confirm).toHaveBeenCalledOnce()
  expect(captureDocument()).toEqual(dirtyDocument)
  events.get('beforeunload')!(leave)
  expect(leave.preventDefault).toHaveBeenCalledOnce()
  expect(leave.returnValue).toBe('')
  session.markSaved(dirtyDocument)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(session.confirmReplace()).toBe(true)
  expect(confirm).toHaveBeenCalledOnce()
})

it('subscribes to every document owner while ignoring derived-only canvas changes', () => {
  const session = createDocumentSession()
  useCanvasStore.setState({ calculationStatus: 'success', systemInputs: { ore: 10 } })
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useRecipeStore.getState().setRecipe('r', {
    recipe_id: 'r', machine_name: 'Unsaved recipe', system: 'custom', recipe_type_id: 'custom_generic', recipe_type_parameters: {}, duration_seconds: 1, inputs: [], outputs: [], metadata: {},
  })
  // Recipe and canvas stores notify separately during an add transaction.
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useCanvasStore.getState().setNodes([{ id: 'r', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }])
  expect(useCanvasStore.getState().isDirty).toBe(true)
  session.markSaved(captureDocument())
  useGlobalResourceTable.getState().addCategory({ id: 'session-custom', displayName: 'Custom', base_unit: 'session-widget', themeColor: 'blue', preferred_time_base: 'rate_per_sec' })
  expect(useCanvasStore.getState().isDirty).toBe(true)
  session.markSaved(captureDocument())
  useCanvasStore.getState().setNetworkConfiguration({ ...useCanvasStore.getState().networkConfiguration, machines: { r: { installed: 2, operatingUpper: null } } })
  expect(useCanvasStore.getState().isDirty).toBe(true)
})

it('defers full document capture and recovery until node dragging ends', async () => {
  const session = createDocumentSession()
  const node = (x: number, dragging: boolean) => ({
    id: 'drag-target', type: 'sourceNode' as const, position: { x, y: 0 }, dragging, data: { ports: [] },
  })
  for (let frame = 1; frame <= 60; frame++) useCanvasStore.getState().setNodes([node(frame, true)])
  expect(useCanvasStore.getState().isDirty).toBe(true)
  await vi.advanceTimersByTimeAsync(1000)
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  useCanvasStore.getState().setNodes([node(60, false)])
  await vi.advanceTimersByTimeAsync(1000)
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  expect(vi.mocked(saveDocumentRecovery).mock.calls.map(([record]) =>
    record.document.ui.nodes.map(({ id, position }) => ({ id, position })),
  )).toEqual([[{ id: 'drag-target', position: { x: 60, y: 0 } }]])
  expect(session.confirmReplace()).toBe(false)
})

it('does not clear newer edits when an earlier captured save finishes', () => {
  const session = createDocumentSession()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  const savedSnapshot = captureDocument()
  useSettingsStore.getState().setTps(initialSettings.tps + 2)
  session.markSaved(savedSnapshot)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  expect(session.confirmReplace()).toBe(false)
})

it('tracks display preferences in saved identity and document history without invalidating retained results', () => {
  const session = createDocumentSession()
  useCanvasStore.setState({ calculationStatus: 'success', systemInputs: { ore: 10 } })
  const modelBefore = captureSnapshot([], [])
  const canvasBefore = useCanvasStore.getState()
  useNodeDisplayStore.getState().selectMode('detailed')
  expect(useCanvasStore.getState()).toEqual({ ...canvasBefore, isDirty: true })
  expect(captureSnapshot([], [])).toEqual({ ...modelBefore, nodeDisplayMode: 'detailed' })
  session.markSaved(captureDocument())
  expect(useCanvasStore.getState().isDirty).toBe(false)
  useNodeDisplayStore.getState().selectMode('standard')
  restoreSnapshot(modelBefore)
  expect(useNodeDisplayStore.getState().mode).toBe(modelBefore.nodeDisplayMode)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  useNodeDisplayStore.getState().selectMode('detailed')
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('removes leave listeners and document subscriptions when the session ends', () => {
  createDocumentSession()
  expect(events.has('beforeunload')).toBe(true)
  lifecycle.cleanups.splice(0).forEach(cleanup => cleanup())
  expect(events.has('beforeunload')).toBe(false)
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('changes document identity on replacement and disposal, independently of edits and saves', () => {
  const session = createDocumentSession()
  const original = session.getDocumentIdentity()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  session.markSaved(captureDocument())
  expect(session.getDocumentIdentity()).toBe(original)
  session.markOpened()
  const replacement = session.getDocumentIdentity()
  expect(replacement).not.toBe(original)
  lifecycle.cleanups.splice(0).forEach(cleanup => cleanup())
  expect(session.getDocumentIdentity()).not.toBe(replacement)
})

it('recovers applied inputs without acknowledging the normal save baseline', async () => {
  const session = createDocumentSession()
  const saved = captureDocument()
  useCanvasStore.setState({ calculationStatus: 'success', systemInputs: { ore: 10 } })
  await vi.advanceTimersByTimeAsync(1000)
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  expect(vi.mocked(saveDocumentRecovery).mock.calls[0][0].document).toEqual(captureDocument())
  expect(useCanvasStore.getState().isDirty).toBe(true)
  expect(session.confirmReplace()).toBe(false)
  useSettingsStore.getState().setTps(saved.environment.ticksPerSecond)
  // Normal save identity is still the original captured input, independently of recovery.
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('writes only the stable graph after owner notifications and cancels writes on replacement', async () => {
  const session = createDocumentSession()
  const before = captureDocument()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  useSettingsStore.getState().setTps(before.environment.ticksPerSecond)
  await vi.advanceTimersByTimeAsync(1000)
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  session.markOpened()
  await vi.advanceTimersByTimeAsync(1000)
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  useSettingsStore.getState().setTps(initialSettings.tps + 2)
  await vi.advanceTimersByTimeAsync(1000)
  expect(vi.mocked(saveDocumentRecovery).mock.calls[0][0].document).toEqual(captureDocument())
})

it('recovers a whole-document edit and its undo in the same session without acknowledging a save', async () => {
  const session = createDocumentSession(), identity = session.getDocumentIdentity()
  const capture = () => captureSnapshot(useCanvasStore.getState().nodes, useCanvasStore.getState().edges)
  const history = createHistory({ capture, restore: snapshot => {
    restoreSnapshot(snapshot)
    useCanvasStore.getState().setNodes(snapshot.nodes)
    useCanvasStore.getState().setEdges(snapshot.edges)
  } })
  const before = captureDocument(), candidate = structuredClone(before)
  candidate.environment.ticksPerSecond += 1
  // Scenario and recovery application share this production transaction; neither opens a file.
  applyDocumentSnapshot(candidate, history.commit, {
    setNodes: useCanvasStore.getState().setNodes, setEdges: useCanvasStore.getState().setEdges,
    normalizeCanvasNode, resetSystemStats: useCanvasStore.getState().invalidateCalculation,
  })
  session.invalidateDocumentIdentity()
  expect(session.getDocumentIdentity()).not.toBe(identity)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  await vi.advanceTimersByTimeAsync(1000)
  expect(vi.mocked(saveDocumentRecovery).mock.calls[0][0].document).toEqual(candidate)
  history.undo()
  await vi.advanceTimersByTimeAsync(1000)
  const [applied, undone] = vi.mocked(saveDocumentRecovery).mock.calls.map(([record]) => record)
  expect(undone.id).toBe(applied.id)
  expect(undone.document).toEqual(before)
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('recovers a cleared document even when no further edit follows', async () => {
  useCanvasStore.getState().setNodes([{ id: 'saved', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } }])
  const session = createDocumentSession(), identity = session.getDocumentIdentity()
  useCanvasStore.getState().clearAll()
  session.invalidateDocumentIdentity()
  expect(session.getDocumentIdentity()).not.toBe(identity)
  await vi.advanceTimersByTimeAsync(1000)
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  expect(vi.mocked(saveDocumentRecovery).mock.calls[0][0].document).toEqual(captureDocument())
  expect(useCanvasStore.getState().isDirty).toBe(true)
  expect(session.confirmReplace()).toBe(false)
})

it.each(['save', 'discard', 'cancel', 'failed'] as const)('protects the file-save baseline while resolving a draft: %s', async decision => {
  const session = createDocumentSession(), guard = createEditorGuard()
  const storage = { setItem: vi.fn() }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('alert', vi.fn())
  const before = captureDocument()
  const file = useFileIO({ storageKey: 'document', fileInputRef: { current: null },
    nodesRef: { current: [] }, edgesRef: { current: [] },
    setNodes: useCanvasStore.getState().setNodes, setEdges: useCanvasStore.getState().setEdges,
    normalizeCanvasNode, resetSystemStats: useCanvasStore.getState().invalidateCalculation,
    commitEdit: action => action(), confirmReplace: session.confirmReplace,
    onLoaded: vi.fn(), onSaved: session.markSaved,
    getDocumentIdentity: session.getDocumentIdentity, requestDocumentEdit: guard.request, runDocumentOperation: operation => runAuthorizedDocumentOperation(guard.request, operation),
  })
  const discard = vi.fn()
  guard.register({ dirty: true, discard, save: () => {
    if (decision === 'failed') return false
    useSettingsStore.getState().setTps(before.environment.ticksPerSecond + 1)
    return true
  } })
  // The application's ordinary Save command resolves the editor before capturing its snapshot.
  guard.request(() => { void file.handleSaveCanvas() })
  expect(storage.setItem).not.toHaveBeenCalled()
  if (decision === 'save' || decision === 'failed') await guard.save()
  else guard[decision]()
  if (decision === 'save' || decision === 'discard') {
    expect(storage.setItem).toHaveBeenCalledOnce()
    expect(JSON.parse(storage.setItem.mock.calls[0][1])).toEqual(captureDocument())
    expect(captureDocument().environment.ticksPerSecond).toBe(before.environment.ticksPerSecond + (decision === 'save' ? 1 : 0))
    expect(useCanvasStore.getState().isDirty).toBe(false)
  } else {
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(discard).not.toHaveBeenCalled()
    expect(guard.hasDraft()).toBe(true)
  }
})

it('recreates recovery after the StrictMode effect cleanup and setup cycle', async () => {
  createDocumentSession()
  lifecycle.cleanups.splice(0).forEach(cleanup => cleanup())
  lifecycle.cleanups.push(lifecycle.setups[0]())
  await vi.advanceTimersByTimeAsync(1000)
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  useSettingsStore.getState().setTps(initialSettings.tps + 1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  expect(vi.mocked(saveDocumentRecovery).mock.calls[0][0].document).toEqual(captureDocument())
})
