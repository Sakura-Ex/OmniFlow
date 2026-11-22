import { runAuthorizedDocumentOperation } from './authorizedDocumentOperation'
// @vitest-environment jsdom
import { fixtureValue } from '../../../fixtures/assertions'
import { mount } from '../../../tests/helpers/reactDom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createElement, useLayoutEffect, type ChangeEvent } from 'react'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { createHistory } from '@/common/utils/history'
import { createSaveBaseline, documentKey } from '@/common/utils/saveBaseline'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { readCanvasDocument } from '@/features/file-io/canvasDocument'
import { captureDocument } from '@/features/file-io/captureDocument'
import { useFileIO } from '@/features/file-io/hooks/useFileIO'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import * as exampleDocuments from '@/features/file-io/exampleDocuments'
import {
  createLocalDocument,
  readLocalDocument,
  updateLocalDocument,
  markLocalDocumentOpened,
  type LocalDocumentRecord,
} from '@/features/file-io/localDocuments'

vi.mock('@/features/file-io/localDocuments', () => ({
  createLocalDocument: vi.fn(),
  readLocalDocument: vi.fn(),
  updateLocalDocument: vi.fn(),
  markLocalDocumentOpened: vi.fn(),
}))

const initialSettings = useSettingsStore.getState()
const initialRegistry = useGlobalResourceTable.getState()

beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  useNodeDisplayStore.setState({ mode: 'compact' })
  vi.stubGlobal('alert', vi.fn())
  vi.mocked(createLocalDocument).mockReset()
  vi.mocked(readLocalDocument).mockReset()
  vi.mocked(updateLocalDocument).mockReset()
  vi.mocked(markLocalDocumentOpened)
    .mockReset()
    .mockImplementation(id => Promise.resolve(localRecord(id)))
})
afterEach(() => {
  useSettingsStore.setState(initialSettings, true)
  useGlobalResourceTable.setState(initialRegistry, true)
  vi.restoreAllMocks()
})

const originalActEnvironment = Object.getOwnPropertyDescriptor(
  globalThis,
  'IS_REACT_ACT_ENVIRONMENT',
)
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

for (const cycle of [1, 2]) {
  it(`preserves the act environment and localStorage through automatic unmount (cycle ${cycle})`, ({
    onTestFinished,
  }) => {
    expect(Object.getOwnPropertyDescriptor(globalThis, 'localStorage')).toEqual(originalStorage)
    const storage = { getItem: vi.fn<Storage['getItem']>().mockReturnValue(null) }
    vi.stubGlobal('localStorage', storage)
    const cleanup = vi.fn<(environment: unknown, port: Storage | undefined) => void>()
    /** Observe the real root's cleanup before the helper restores global ports.
     * @returns A visible marker for the mounted root.
     */
    function CleanupProbe() {
      useLayoutEffect(
        () => () => {
          cleanup(Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT'), localStorage)
        },
        [],
      )
      return createElement('span', null, 'Mounted cleanup probe')
    }
    mount(createElement(CleanupProbe))
    expect(document.body.textContent).toContain('Mounted cleanup probe')
    // This runs after every afterEach, before the next beforeEach can reset the flag.
    onTestFinished(() => {
      expect(Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')).toEqual(
        originalActEnvironment,
      )
      expect(Object.getOwnPropertyDescriptor(globalThis, 'localStorage')).toEqual(originalStorage)
      expect(document.body.childNodes).toHaveLength(0)
      expect(cleanup.mock.calls).toEqual([[true, storage]])
    })
  })
}

/**
 * Construct file I/O bindings around the supplied document authorization policy.
 * @param requestDocumentEdit - Mock document authorization policy.
 * @returns Hook bindings and controls for the mocked document session.
 */
const setup = (
  requestDocumentEdit: (action: () => void, cancel?: () => void) => void = action => action(),
) => {
  let identity = {}
  /** Replace the mocked document identity to invalidate pending operations. */
  const switchDocument = () => {
    identity = {}
  }
  const node: Node = {
    id: 'original',
    type: 'sourceNode' as const,
    position: { x: 0, y: 0 },
    data: { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }] },
  }
  useCanvasStore.getState().setNodes([node])
  const nodesRef: { current: Node[] } = { current: [node] },
    edgesRef = { current: [] as Edge[] }
  const baseline = createSaveBaseline(captureDocument())
  const history = createHistory({
    /**
     * Capture document inputs from the test store.
     * @returns Snapshot for later restoration.
     */
    capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
    /**
     * Restore the captured test state.
     * @param snapshot - Fixture state to load or restore.
     */
    restore: snapshot => {
      restoreSnapshot(snapshot)
      nodesRef.current = snapshot.nodes
      edgesRef.current = snapshot.edges
      useCanvasStore.getState().setNodes(snapshot.nodes)
      useCanvasStore.getState().setEdges(snapshot.edges)
    },
  })
  const storage = {
    setItem: vi.fn<(key: string, value: string) => void>(),
    getItem: vi.fn<(key: string) => string | null>(),
  }
  vi.stubGlobal('localStorage', storage)
  /**
   * Approve replacing the active test document.
   * @returns True to allow the replacement.
   */
  const confirmReplace = vi.fn(() => true)
  /**
   * Update the saved baseline after a completed file save.
   * @param snapshot - Snapshot written to persistent storage.
   * @returns {void}
   */
  const onSaved = vi.fn(snapshot => baseline.markSaved(snapshot))
  /**
   * Replace the session and establish the loaded document as its saved baseline.
   * @param snapshot - Loaded snapshot for the new document baseline.
   */
  const onLoaded = vi.fn(snapshot => {
    switchDocument()
    history.clear()
    baseline.markSaved(snapshot)
    useCanvasStore.setState({ isDirty: baseline.isDirty(captureDocument()) })
  })
  const commitEdit = vi.fn(history.commit)
  /**
   * Bypass node normalization in this command fixture.
   * @param input - Node submitted by the loader.
   * @returns The original node.
   */
  const normalizeCanvasNode = vi.fn((input: Node) => input)
  /**
   * Delegate system-stat reset to the real canvas store.
   * @returns {void}
   */
  const resetSystemStats = vi.fn(() => useCanvasStore.getState().resetCalculationState())
  let operations: ReturnType<typeof useFileIO> | undefined
  /** Mount the real file operations against the test's document owners.
   * @returns No rendered content.
   */
  function Harness() {
    operations = useFileIO({
      storageKey: 'test-document',
      fileInputRef: { current: null },
      nodesRef,
      edgesRef,
      /**
       * Replace the nodes in the fixture canvas store.
       * @param nodes - Replacement fixture nodes.
       */
      setNodes: nodes => {
        useCanvasStore.getState().setNodes(nodes)
      },
      /**
       * Replace the edges in the fixture canvas store.
       * @param edges - Replacement fixture edges.
       */
      setEdges: edges => {
        useCanvasStore.getState().setEdges(edges)
      },
      commitEdit,
      confirmReplace,
      onSaved,
      onLoaded,
      normalizeCanvasNode,
      resetSystemStats,
      /**
       * Expose the current mocked document identity.
       * @returns Current identity token.
       */
      getDocumentIdentity: () => identity,
      requestDocumentEdit,
      /**
       * Run the operation through the test document guard.
       * @param operation - Operation submitted by the fixture.
       * @returns Promise for the committed or cancelled outcome.
       */
      runDocumentOperation: operation =>
        runAuthorizedDocumentOperation((action, cancel) => {
          let accepted = false
          requestDocumentEdit(
            () => {
              accepted = true
              action()
            },
            () => cancel?.('cancelled'),
          )
          return accepted ? 'accepted' : 'pending'
        }, operation),
    })
    return null
  }
  mount(createElement(Harness))
  const incoming = captureDocument()
  fixtureValue(incoming.ui.nodes[0]).id = 'loaded'
  storage.getItem.mockReturnValue(JSON.stringify(incoming))
  return {
    ...fixtureValue(operations),
    storage,
    baseline,
    history,
    nodesRef,
    edgesRef,
    confirmReplace,
    onSaved,
    onLoaded,
    commitEdit,
    normalizeCanvasNode,
    resetSystemStats,
    switchDocument,
  }
}

/** Control native file completions independently from the invocation order.
 * @returns Deferred readers and file selection events.
 */
function deferredImports() {
  const readers: Array<{
    /**
     * Signal completion on the simulated file reader.
     * @param payload - Payload returned by the simulated file read.
     */
    finish: (payload: unknown) => void
  }> = []
  vi.stubGlobal(
    'FileReader',
    class {
      result = ''
      onload: (() => void) | null = null
      /** Retain this read until the test completes it. */
      readAsText() {
        readers.push({
          /**
           * Complete the simulated file read and notify its load handler.
           * @param payload - Payload returned by the simulated file read.
           */
          finish: payload => {
            this.result = JSON.stringify(payload)
            this.onload?.()
          },
        })
      }
    },
  )
  /**
   * Create a change event fixture carrying the selected import file.
   * @returns Synthetic input change event containing a selected file.
   */
  const event = () =>
    ({
      target: { files: [{}], value: 'selected.json' },
    }) as unknown as ChangeEvent<HTMLInputElement>
  return { readers, event }
}

it('ignores a completed file read after replacing the document even with identical inputs', () => {
  const action = setup(),
    reads = deferredImports()
  const incoming = captureDocument()
  action.handleImportJson(reads.event())
  action.switchDocument()
  fixtureValue(reads.readers[0]).finish(incoming)
  expect(action.confirmReplace).not.toHaveBeenCalled()
  expect(action.commitEdit).not.toHaveBeenCalled()
  expect(action.onLoaded).not.toHaveBeenCalled()
})

it('accepts only the latest import when file reads finish out of order', () => {
  const action = setup(),
    reads = deferredImports()
  const first = captureDocument(),
    second = structuredClone(first)
  fixtureValue(first.ui.nodes[0]).id = 'first'
  fixtureValue(second.ui.nodes[0]).id = 'second'
  action.handleImportJson(reads.event())
  action.handleImportJson(reads.event())
  fixtureValue(reads.readers[1]).finish(second)
  fixtureValue(reads.readers[0]).finish(first)
  expect(fixtureValue(action.nodesRef.current[0]).id).toBe('second')
  expect(action.commitEdit).toHaveBeenCalledOnce()
  expect(action.onLoaded).toHaveBeenCalledOnce()
})

it.each([false, true])(
  'waits for the application to resolve a new import draft (accepted: %s)',
  accepted => {
    const guard = deferredDocumentEdit(),
      action = setup(guard.request),
      reads = deferredImports()
    const incoming = captureDocument()
    fixtureValue(incoming.ui.nodes[0]).id = 'imported'
    action.handleImportJson(reads.event())

    fixtureValue(reads.readers[0]).finish(incoming)
    expect(guard.request).toHaveBeenCalledOnce()
    expect(action.commitEdit).not.toHaveBeenCalled()
    if (accepted) guard.accept()
    expect(action.commitEdit).toHaveBeenCalledTimes(accepted ? 1 : 0)
  },
)

it('rechecks import identity after waiting for the draft decision', () => {
  const guard = deferredDocumentEdit(),
    action = setup(guard.request),
    reads = deferredImports()
  action.handleImportJson(reads.event())

  fixtureValue(reads.readers[0]).finish(captureDocument())
  action.switchDocument()
  guard.accept()
  expect(action.commitEdit).not.toHaveBeenCalled()
  expect(action.confirmReplace).not.toHaveBeenCalled()
})

it('invalidates an import awaiting a draft decision when another file is selected', () => {
  const guard = deferredDocumentEdit(),
    action = setup(guard.request),
    reads = deferredImports()
  const incoming = captureDocument()
  action.handleImportJson(reads.event())
  fixtureValue(reads.readers[0]).finish(incoming)
  action.handleImportJson(reads.event())
  guard.accept()
  expect(action.commitEdit).not.toHaveBeenCalled()
  fixtureValue(incoming.ui.nodes[0]).id = 'latest'
  fixtureValue(reads.readers[1]).finish(incoming)
  guard.accept()
  expect(action.commitEdit).toHaveBeenCalledOnce()
  expect(fixtureValue(action.nodesRef.current[0]).id).toBe('latest')
})

it('loads an example through a guarded transaction with fresh history while preserving the local save', () => {
  const action = setup(),
    expected = exampleDocuments.createExampleDocument('starter')
  const saved = action.storage.getItem('test-document')
  action.history.commit(() =>
    useSettingsStore.getState().setTps(useSettingsStore.getState().tps === 50 ? 60 : 50),
  )
  expect(action.history.canUndo()).toBe(true)
  expect(action.handleLoadExample('starter')).toBe(true)
  expect(action.confirmReplace).toHaveBeenCalledOnce()
  expect(action.commitEdit).toHaveBeenCalledOnce()
  expect(action.onLoaded).toHaveBeenCalledOnce()
  expect(fixtureValue(action.onLoaded.mock.calls[0])[0]).toEqual(captureDocument())
  expect(action.nodesRef.current.map(node => node.id)).toEqual(
    expected.ui.nodes.map(node => node.id),
  )
  expect(action.nodesRef.current).toEqual(useCanvasStore.getState().nodes)
  expect(action.edgesRef.current).toEqual(expected.ui.edges)
  expect(useSettingsStore.getState().units).toEqual(expected.environment)
  expect(useCanvasStore.getState()).toMatchObject({ isDirty: false, calculationStatus: 'idle' })
  expect(action.baseline.isDirty(captureDocument())).toBe(false)
  expect(action.history.canUndo()).toBe(false)
  expect(action.history.canRedo()).toBe(false)
  expect(action.storage.setItem).not.toHaveBeenCalled()
  expect(action.storage.getItem('test-document')).toBe(saved)
  expect(action.onSaved).not.toHaveBeenCalled()
})

it('leaves the document, unsaved edits and history intact when example loading is cancelled', () => {
  const action = setup()
  action.history.commit(() =>
    useSettingsStore.getState().setTps(useSettingsStore.getState().tps === 50 ? 60 : 50),
  )
  const before = captureDocument(),
    canvas = useCanvasStore.getState(),
    revision = action.history.getRevision()
  action.confirmReplace.mockReturnValue(false)
  expect(action.handleLoadExample('starter')).toBe(false)
  expect(captureDocument()).toEqual(before)
  expect(useCanvasStore.getState()).toBe(canvas)
  expect(action.history.getRevision()).toBe(revision)
  expect(action.history.canUndo()).toBe(true)
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  expect(action.commitEdit).not.toHaveBeenCalled()
  expect(action.onLoaded).not.toHaveBeenCalled()
  expect(action.resetSystemStats).not.toHaveBeenCalled()
  expect(action.storage.setItem).not.toHaveBeenCalled()
})

it('reports an unknown example without changing the current document', () => {
  const action = setup(),
    before = captureDocument()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(action.handleLoadExample('unknown-example')).toBe(false)
  expect(captureDocument()).toEqual(before)
  expect(action.confirmReplace).not.toHaveBeenCalled()
  expect(action.commitEdit).not.toHaveBeenCalled()
  expect(action.onLoaded).not.toHaveBeenCalled()
  expect(action.history.canUndo()).toBe(false)
  expect(action.storage.setItem).not.toHaveBeenCalled()
  expect(alert).toHaveBeenCalledOnce()
})

it('rolls back an example replacement failure without changing the save baseline or history', () => {
  const action = setup()
  action.history.commit(() =>
    useSettingsStore.getState().setTps(useSettingsStore.getState().tps === 50 ? 60 : 50),
  )
  const before = captureDocument(),
    revision = action.history.getRevision()
  action.normalizeCanvasNode.mockImplementationOnce(() => {
    throw new Error('Example normalization failed')
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(action.handleLoadExample('starter')).toBe(false)
  expect(captureDocument()).toEqual(before)
  expect(action.nodesRef.current).toEqual(useCanvasStore.getState().nodes)
  expect(action.history.getRevision()).toBe(revision)
  expect(action.history.canUndo()).toBe(true)
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  expect(action.onLoaded).not.toHaveBeenCalled()
  expect(action.storage.setItem).not.toHaveBeenCalled()
  expect(alert).toHaveBeenCalledOnce()
})

it('creates a blank document through one guarded replacement without overwriting saved local content', () => {
  const action = setup(),
    expected = createBlankDocument()
  const saved = action.storage.getItem('test-document')
  action.storage.getItem.mockImplementation((key: string) =>
    key === 'omniflow.ui.nodeDisplayMode' ? 'standard' : saved,
  )
  useNodeDisplayStore.getState().restoreMode('detailed')
  action.history.commit(() => useSettingsStore.getState().setTps(60))
  useGlobalResourceTable.getState().addCategory({
    id: 'old-category',
    displayName: 'Old',
    base_unit: 'old-unit',
    themeColor: 'blue',
    preferred_time_base: 'per_cycle',
  })
  useCanvasStore.setState({
    calculationStatus: 'success',
    netSummaries: [
      { id: 'old', resourceId: 'item:ore', portKeys: [], source: 1, delivery: 1, spill: 0 },
    ],
    systemSpills: { old: 1 },
    calculationMessage: 'old',
    calculationIssues: [{ code: 'old', message: 'old', path: [] }],
  })
  expect(action.history.canUndo()).toBe(true)
  expect(action.handleNewCanvas()).toBe(true)
  expect(action.confirmReplace).toHaveBeenCalledOnce()
  expect(action.commitEdit).toHaveBeenCalledOnce()
  expect(action.onLoaded).toHaveBeenCalledOnce()
  expect(action.nodesRef.current).toEqual([])
  expect(action.edgesRef.current).toEqual([])
  expect(useCanvasStore.getState()).toMatchObject({
    nodes: [],
    edges: [],
    groups: [],
    isDirty: false,
    calculationStatus: 'idle',
    calculationMessage: null,
    calculationIssues: [],
    netSummaries: [],
    systemSpills: {},
  })
  expect(useRecipeStore.getState().dumpAll()).toEqual({})
  expect(useSettingsStore.getState().units).toEqual(expected.environment)
  expect(useGlobalResourceTable.getState().categories).toEqual(expected.registry.categories)
  expect(useNodeDisplayStore.getState().mode).toBe('standard')
  expect(action.history.canUndo()).toBe(false)
  expect(action.history.canRedo()).toBe(false)
  expect(action.baseline.isDirty(captureDocument())).toBe(false)
  expect(action.storage.setItem).not.toHaveBeenCalled()
  expect(action.storage.getItem('test-document')).toBe(saved)
  expect(action.onSaved).not.toHaveBeenCalled()
})

it('leaves every current document owner, history and save baseline unchanged when new is cancelled', () => {
  const action = setup()
  action.history.commit(() =>
    useSettingsStore.getState().setTps(useSettingsStore.getState().tps === 50 ? 60 : 50),
  )
  useNodeDisplayStore.getState().restoreMode('detailed')
  const before = captureDocument(),
    canvas = useCanvasStore.getState(),
    revision = action.history.getRevision()
  action.confirmReplace.mockReturnValue(false)
  expect(action.handleNewCanvas()).toBe(false)
  expect(captureDocument()).toEqual(before)
  expect(useCanvasStore.getState()).toBe(canvas)
  expect(action.history.getRevision()).toBe(revision)
  expect(action.history.canUndo()).toBe(true)
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  expect(action.onLoaded).not.toHaveBeenCalled()
  expect(action.resetSystemStats).not.toHaveBeenCalled()
  expect(action.storage.setItem).not.toHaveBeenCalled()
})

it('rolls back a failed new document and retains prior display, history and save acknowledgement', () => {
  const action = setup()
  action.history.commit(() =>
    useSettingsStore.getState().setTps(useSettingsStore.getState().tps === 50 ? 60 : 50),
  )
  useNodeDisplayStore.getState().restoreMode('detailed')
  const before = captureDocument(),
    revision = action.history.getRevision()
  action.resetSystemStats.mockImplementationOnce(() => {
    throw new Error('replacement failed')
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(action.handleNewCanvas()).toBe(false)
  expect(captureDocument()).toEqual(before)
  expect(useNodeDisplayStore.getState().mode).toBe('detailed')
  expect(action.history.getRevision()).toBe(revision)
  expect(action.history.canUndo()).toBe(true)
  expect(action.onLoaded).not.toHaveBeenCalled()
  expect(action.storage.setItem).not.toHaveBeenCalled()
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  expect(alert).toHaveBeenCalled()
})

it('acknowledges only a successfully stored snapshot and keeps failed saves dirty', async () => {
  const action = setup()
  useCanvasStore
    .getState()
    .setNodes([
      { ...fixtureValue(fixtureValue(action.nodesRef.current[0])), position: { x: 10, y: 0 } },
    ])
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  action.storage.setItem.mockImplementationOnce(() => {
    throw new Error('Storage full')
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await action.handleSaveCanvas()
  expect(action.onSaved).not.toHaveBeenCalled()
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  await action.handleSaveCanvas()
  expect(action.onSaved).toHaveBeenCalledOnce()
  expect(fixtureValue(action.onSaved.mock.calls[0])[0]).toEqual(
    JSON.parse(fixtureValue(action.storage.setItem.mock.calls[1])[1]),
  )
  expect(action.baseline.isDirty(captureDocument())).toBe(false)
})

it('preserves document, save baseline and history when replacement is cancelled', () => {
  const action = setup()
  action.confirmReplace.mockReturnValue(false)
  const before = captureDocument()
  action.handleLoadCanvas()
  expect(action.confirmReplace).toHaveBeenCalledOnce()
  expect(action.commitEdit).not.toHaveBeenCalled()
  expect(action.onLoaded).not.toHaveBeenCalled()
  expect(action.history.canUndo()).toBe(false)
  expect(captureDocument()).toEqual(before)
  expect(action.baseline.isDirty(captureDocument())).toBe(false)
})

it.each([2, 3, 4, 5, 6, 7, 8])(
  'rejects unsupported saved version %s before confirmation, history or store replacement',
  version => {
    const action = setup()
    action.storage.getItem.mockReturnValue(JSON.stringify({ ...captureDocument(), version }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const before = captureDocument()
    action.handleLoadCanvas()
    expect(alert).toHaveBeenCalled()
    expect(action.confirmReplace).not.toHaveBeenCalled()
    expect(action.commitEdit).not.toHaveBeenCalled()
    expect(action.onLoaded).not.toHaveBeenCalled()
    expect(captureDocument()).toEqual(before)
  },
)

it('loads through one transaction and establishes the loaded baseline with fresh history', () => {
  const action = setup()
  action.handleLoadCanvas()
  expect(action.commitEdit).toHaveBeenCalledOnce()
  expect(action.onLoaded).toHaveBeenCalledOnce()
  expect(fixtureValue(action.nodesRef.current[0]).id).toBe('loaded')
  expect(action.nodesRef.current).toEqual(useCanvasStore.getState().nodes)
  expect(action.edgesRef.current).toEqual(useCanvasStore.getState().edges)
  expect(fixtureValue(action.onLoaded.mock.calls[0])[0]).toEqual(captureDocument())
  expect(action.baseline.isDirty(captureDocument())).toBe(false)
  expect(action.history.canUndo()).toBe(false)
  expect(action.history.canRedo()).toBe(false)
})

it('rolls a failed replacement back without acknowledging it as saved', () => {
  const action = setup()
  action.normalizeCanvasNode.mockImplementationOnce(() => {
    throw new Error('Invalid normalized node')
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const before = captureDocument()
  action.handleLoadCanvas()
  expect(alert).toHaveBeenCalled()
  expect(action.onLoaded).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(before)
  expect(action.history.canUndo()).toBe(false)
})

it('checks replacement permission when asynchronous file reading completes', () => {
  const action = setup(),
    reads = deferredImports()
  const incoming = captureDocument(),
    event = reads.event()
  action.handleImportJson(event)
  expect(action.confirmReplace).not.toHaveBeenCalled()
  expect(event.target.value).toBe('')
  action.confirmReplace.mockReturnValue(false)
  const before = captureDocument()
  fixtureValue(reads.readers[0]).finish(incoming)
  expect(action.confirmReplace).toHaveBeenCalledOnce()
  expect(action.commitEdit).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(before)
})

it('saves and restores document display mode without overwriting the last explicit local preference', async () => {
  const action = setup()
  useNodeDisplayStore.getState().selectMode('detailed')
  await action.handleSaveCanvas()
  const saved: unknown = JSON.parse(fixtureValue(action.storage.setItem.mock.calls.at(-1))[1])
  expect(readCanvasDocument(saved).document.ui.nodeDisplayMode).toBe('detailed')
  useNodeDisplayStore.getState().selectMode('standard')
  action.storage.getItem.mockReturnValue(JSON.stringify(saved))
  const writes = action.storage.setItem.mock.calls.length
  action.handleLoadCanvas()
  expect(useNodeDisplayStore.getState().mode).toBe('detailed')
  expect(action.storage.setItem).toHaveBeenCalledTimes(writes)
  expect(action.baseline.isDirty(captureDocument())).toBe(false)
})

it.each([
  ['standard', 'standard'],
  [null, 'compact'],
  ['unknown', 'compact'],
] as const)(
  'opens legacy documents using local preference %s with fallback %s',
  (preference, expected) => {
    const action = setup()
    const legacy = captureDocument()
    delete legacy.ui.nodeDisplayMode
    action.storage.getItem.mockImplementation((key: string) =>
      key === 'test-document' ? JSON.stringify(legacy) : preference,
    )
    action.handleLoadCanvas()
    expect(useNodeDisplayStore.getState().mode).toBe(expected)
    expect(action.baseline.isDirty(captureDocument())).toBe(false)
  },
)

it('rejects invalid display preferences and preserves the current display on failed replacement', () => {
  const action = setup()
  useNodeDisplayStore.getState().selectMode('detailed')
  const invalid = {
    ...captureDocument(),
    ui: { ...captureDocument().ui, nodeDisplayMode: 'unknown' },
  }
  action.storage.getItem.mockReturnValue(JSON.stringify(invalid))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  action.handleLoadCanvas()
  expect(action.confirmReplace).not.toHaveBeenCalled()
  expect(useNodeDisplayStore.getState().mode).toBe('detailed')
  const valid = captureDocument()
  valid.ui.nodeDisplayMode = 'compact'
  action.storage.getItem.mockReturnValue(JSON.stringify(valid))
  action.normalizeCanvasNode.mockImplementationOnce(() => {
    throw new Error('Invalid normalized node')
  })
  action.handleLoadCanvas()
  expect(useNodeDisplayStore.getState().mode).toBe('detailed')
  expect(action.onLoaded).not.toHaveBeenCalled()
})

it('unmounts the old graph before replacing a document-specific unit environment', () => {
  const action = setup()
  const incoming = captureDocument()
  const environment = useSettingsStore.getState().units
  useSettingsStore.getState().setEnvironment({
    ...environment,
    definitions: [
      ...environment.definitions,
      {
        id: 'minute-test',
        symbol: 'min',
        scale: 60,
        derived: [{ baseUnitId: 's', exponent: 1 }],
      },
    ],
  })
  const oldNode = {
    ...fixtureValue(fixtureValue(action.nodesRef.current[0])),
    type: 'sourceNode' as const,
    data: {
      ports: [
        {
          portId: 'p',
          category: 'item',
          id: 'ore',
          amount: 1,
          unit: [{ baseUnitId: 'item', exponent: 1 }],
          displayUnit: [
            { baseUnitId: 'item', exponent: 1 },
            { baseUnitId: 'minute-test', exponent: -1 },
          ],
        },
      ],
    },
  }
  useCanvasStore.getState().setNodes([oldNode])
  action.nodesRef.current = [oldNode]
  action.storage.getItem.mockReturnValue(JSON.stringify(incoming))
  const observedGraphSizes: number[] = []
  const unsubscribe = useSettingsStore.subscribe(() =>
    observedGraphSizes.push(useCanvasStore.getState().nodes.length),
  )
  try {
    action.handleLoadCanvas()
    expect(observedGraphSizes).toEqual([0])
    expect(useSettingsStore.getState().units).toEqual(environment)
    expect(useCanvasStore.getState().nodes).toMatchObject(incoming.ui.nodes)
    expect(action.history.canUndo()).toBe(false)
    expect(action.baseline.isDirty(captureDocument())).toBe(false)
  } finally {
    unsubscribe()
    useSettingsStore.getState().setEnvironment(environment)
  }
})

/** Hold a requested edit until the application resolves a draft.
 * @returns A controlled application boundary and its acceptance action.
 */
function deferredDocumentEdit() {
  let pending: (() => void) | undefined
  return {
    /**
     * Hold a document mutation until the test authorizes it.
     * @param action - Deferred document mutation.
     */
    request: vi.fn((action: () => void) => {
      pending = action
    }),
    /**
     * Run the pending action recorded by the test guard.
     * @returns {void}
     */
    accept: () => pending?.(),
  }
}

/** Build a persisted named-document response for application orchestration tests.
 * @param id - Stable saved-document identity.
 * @returns A detached current-format document record.
 */
function localRecord(id = 'named'): LocalDocumentRecord {
  return {
    id,
    name: `Document ${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    openedAt: null,
    document: captureDocument(),
  }
}

it('binds Save As to an independent document and updates that target without writing the original slot', async () => {
  const action = setup(),
    original = localRecord()
  vi.mocked(createLocalDocument).mockResolvedValue(original)
  await action.handleSaveAs(original.name)
  expect(action.onSaved).toHaveBeenCalledWith(original.document)
  useCanvasStore
    .getState()
    .setNodes([{ ...fixtureValue(useCanvasStore.getState().nodes[0]), position: { x: 30, y: 40 } }])
  const changed = captureDocument()
  vi.mocked(updateLocalDocument).mockResolvedValue({ ...original, document: changed })
  await action.handleSaveCanvas()
  expect(updateLocalDocument).toHaveBeenCalledWith(
    original.id,
    documentKey(original.document),
    changed,
  )
  expect(action.storage.setItem).not.toHaveBeenCalled()
  expect(action.baseline.isDirty(captureDocument())).toBe(false)
  action.handleNewCanvas()
  await action.handleSaveCanvas()
  expect(action.storage.setItem).toHaveBeenCalledOnce()
})

it('saves captured UI inputs and rejects unsupported persisted formats on load', async () => {
  const action = setup(),
    original = localRecord()
  await action.handleSaveCanvas()
  expect(action.storage.setItem).toHaveBeenCalledWith(
    'test-document',
    JSON.stringify(original.document),
  )
  vi.mocked(createLocalDocument).mockResolvedValue(original)
  await action.handleSaveAs(original.name)
  vi.mocked(updateLocalDocument).mockResolvedValue(original)
  await action.handleSaveCanvas()
  expect(action.onSaved).toHaveBeenCalledTimes(3)
  action.storage.getItem.mockReturnValue(JSON.stringify({ ...original.document, version: 2 }))
  expect(action.handleLoadCanvas()).toBe(false)
  expect(action.commitEdit).not.toHaveBeenCalled()
  expect(action.onLoaded).not.toHaveBeenCalled()
})

it('exports the captured snapshot without acknowledging a save', async () => {
  const action = setup(),
    snapshot = captureDocument()
  /**
   * Use a stable URL for the exported file.
   * @returns Fixture blob URL.
   */
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:export')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  action.handleExportJson()
  expect(createObjectURL).toHaveBeenCalledOnce()
  const exported = fixtureValue(createObjectURL.mock.calls[0])[0]
  expect(exported.type).toBe('application/json')
  const text = await new Promise<string | ArrayBuffer | null>((resolve, reject) => {
    const reader = new FileReader()
    /**
     * Resolve the fixture with the raw contents returned by the reader.
     * @returns {void}
     */
    reader.onload = () => resolve(reader.result)
    /**
     * Reject the fixture read and retain the reader's error as its cause.
     * @returns {void}
     */
    reader.onerror = () => reject(new Error('Cannot read exported JSON', { cause: reader.error }))
    reader.readAsText(exported)
  })
  expect(text).toBe(JSON.stringify(snapshot, null, 2))
  expect(click).toHaveBeenCalledOnce()
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:export')
  expect(action.onSaved).not.toHaveBeenCalled()
  expect(document.querySelector('a[download]')).toBeNull()
})

it('acknowledges only the captured Save As contents and rejects an overlapping save', async () => {
  const action = setup(),
    original = localRecord()
  let finish!: (record: LocalDocumentRecord) => void
  vi.mocked(createLocalDocument).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  // Storage mocks run synchronously; the Promise executor assigns finish before handleSaveAs returns.
  const saved = action.handleSaveAs('First')
  await expect(action.handleSaveAs('Second')).rejects.toThrow('正在保存文档')
  await action.handleSaveCanvas()
  expect(action.storage.setItem).not.toHaveBeenCalled()
  expect(action.onSaved).not.toHaveBeenCalled()
  useCanvasStore.getState().setNodes([])
  finish(original)
  await saved
  expect(action.onSaved).toHaveBeenCalledWith(original.document)
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  expect(createLocalDocument).toHaveBeenCalledOnce()
})

it('retains a completed copy without binding or acknowledging it after a document switch', async () => {
  const action = setup(),
    original = localRecord()
  let finish!: (record: LocalDocumentRecord) => void
  vi.mocked(createLocalDocument).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  const saved = action.handleSaveAs('Copy'),
    rejected = expect(saved).rejects.toThrow('副本已保存')
  action.switchDocument()
  finish(original)
  await rejected
  expect(action.onSaved).not.toHaveBeenCalled()
  await action.handleSaveCanvas()
  expect(action.storage.setItem).toHaveBeenCalledOnce()
})

it('retains the named target and saved baseline when an optimistic update fails', async () => {
  const action = setup(),
    original = localRecord()
  vi.mocked(createLocalDocument).mockResolvedValue(original)
  await action.handleSaveAs(original.name)
  action.onSaved.mockClear()
  useCanvasStore.getState().setNodes([])
  vi.mocked(updateLocalDocument).mockRejectedValueOnce(new Error('saved content changed'))
  await action.handleSaveCanvas()
  expect(action.onSaved).not.toHaveBeenCalled()
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  expect(alert).toHaveBeenLastCalledWith('saved content changed')
  vi.mocked(updateLocalDocument).mockResolvedValueOnce({ ...original, document: captureDocument() })
  await action.handleSaveCanvas()
  expect(updateLocalDocument).toHaveBeenLastCalledWith(
    original.id,
    documentKey(original.document),
    captureDocument(),
  )
})

it('opens a named record through the existing replacement transaction and then saves to its identity', async () => {
  const action = setup(),
    record = localRecord()
  fixtureValue(record.document.ui.nodes[0]).id = 'named-node'
  vi.mocked(readLocalDocument).mockResolvedValue(record)
  expect(await action.handleOpenLocalDocument(record.id)).toBe(true)
  expect(fixtureValue(action.nodesRef.current[0]).id).toBe('named-node')
  expect(action.history.canUndo()).toBe(false)
  expect(markLocalDocumentOpened).toHaveBeenCalledWith(record.id)
  vi.mocked(updateLocalDocument).mockResolvedValue(record)
  await action.handleSaveCanvas()
  expect(updateLocalDocument).toHaveBeenCalledWith(
    record.id,
    documentKey(record.document),
    record.document,
  )
  expect(action.storage.setItem).not.toHaveBeenCalled()
})

it('rereads a source after delayed draft authorization and refuses a changed document identity', async () => {
  const guard = deferredDocumentEdit()
  const request = vi
    .fn<(action: () => void, cancel?: () => void) => void>()
    .mockImplementationOnce(guard.request)
    .mockImplementation(action => action())
  const action = setup(request),
    old = localRecord(),
    latest = structuredClone(old)
  fixtureValue(latest.document.ui.nodes[0]).id = 'latest-saved-node'
  vi.mocked(readLocalDocument).mockResolvedValueOnce(old).mockResolvedValueOnce(latest)
  const opened = action.handleOpenLocalDocument(old.id)
  await vi.waitFor(() => expect(guard.request).toHaveBeenCalledOnce())
  expect(readLocalDocument).toHaveBeenCalledOnce()
  expect(action.commitEdit).not.toHaveBeenCalled()
  expect(action.onLoaded).not.toHaveBeenCalled()
  expect(markLocalDocumentOpened).not.toHaveBeenCalled()
  guard.accept()
  expect(await opened).toBe(true)
  expect(readLocalDocument).toHaveBeenCalledTimes(2)
  expect(fixtureValue(action.nodesRef.current[0]).id).toBe('latest-saved-node')
  let finish!: (record: LocalDocumentRecord) => void
  vi.mocked(readLocalDocument).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  const stale = action.handleOpenLocalDocument(old.id),
    rejected = expect(stale).rejects.toThrow('当前文档已切换')
  action.switchDocument()
  finish(old)
  await rejected
  expect(action.commitEdit).toHaveBeenCalledOnce()
})

it('settles cancelled draft arbitration without loading or changing the saved target', async () => {
  const action = setup((_accept, cancel) => cancel?.()),
    record = localRecord()
  vi.mocked(readLocalDocument).mockResolvedValue(record)
  expect(await action.handleOpenLocalDocument(record.id)).toBe(false)
  expect(action.commitEdit).not.toHaveBeenCalled()
  await action.handleSaveCanvas()
  expect(action.storage.setItem).toHaveBeenCalledOnce()
})

it('does not report a recency write error as a failed document open', async () => {
  const action = setup(),
    record = localRecord()
  vi.mocked(readLocalDocument).mockResolvedValue(record)
  const failure = new Error('recency unavailable')
  let failRecency!: (reason: Error) => void
  vi.mocked(markLocalDocumentOpened).mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        failRecency = reject
      }),
  )
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await action.handleOpenLocalDocument(record.id)).toBe(true)
  expect(markLocalDocumentOpened).toHaveBeenCalledWith(record.id)
  expect(action.onLoaded).toHaveBeenCalledOnce()
  failRecency(failure)
  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith('update document recency failed', failure),
  )
  expect(action.onLoaded).toHaveBeenCalledOnce()
  expect(alert).not.toHaveBeenCalled()
  expect(action.baseline.isDirty(captureDocument())).toBe(false)
  vi.mocked(updateLocalDocument).mockResolvedValueOnce(record)
  await action.handleSaveCanvas()
  expect(updateLocalDocument).toHaveBeenCalledWith(
    record.id,
    documentKey(record.document),
    record.document,
  )
})

it('advances the exact saved baseline after a session-only replacement while keeping newer inputs dirty', async () => {
  const action = setup(),
    original = localRecord()
  vi.mocked(createLocalDocument).mockResolvedValue(original)
  await action.handleSaveAs(original.name)
  action.onSaved.mockClear()
  useCanvasStore
    .getState()
    .setNodes([{ ...fixtureValue(useCanvasStore.getState().nodes[0]), position: { x: 10, y: 20 } }])
  const written = captureDocument()
  let finish!: (record: LocalDocumentRecord) => void
  vi.mocked(updateLocalDocument).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  const saving = action.handleSaveCanvas()
  // Scenario/recovery application changes the session identity while retaining the file target.
  action.switchDocument()
  useCanvasStore.getState().setNodes([])
  finish({ ...original, document: written })
  await saving
  expect(action.onSaved).toHaveBeenCalledExactlyOnceWith(written)
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  const newer = captureDocument()
  vi.mocked(updateLocalDocument).mockResolvedValueOnce({ ...original, document: newer })
  await action.handleSaveCanvas()
  expect(updateLocalDocument).toHaveBeenLastCalledWith(original.id, documentKey(written), newer)
  expect(action.onSaved).toHaveBeenCalledTimes(2)
})

it('requires leave confirmation when a retained scenario matches the old baseline but a pending save wrote different content', async () => {
  const action = setup(),
    original = localRecord()
  const originalNodes = structuredClone(useCanvasStore.getState().nodes)
  vi.mocked(createLocalDocument).mockResolvedValue(original)
  await action.handleSaveAs(original.name)
  action.onSaved.mockClear()
  useCanvasStore
    .getState()
    .setNodes([{ ...fixtureValue(originalNodes[0]), position: { x: 10, y: 20 } }])
  const written = captureDocument()
  let finish!: (record: LocalDocumentRecord) => void
  vi.mocked(updateLocalDocument).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  const saving = action.handleSaveCanvas()
  // Restore A while its edit B is being written to the same named document.
  action.switchDocument()
  useCanvasStore.getState().setNodes(originalNodes)
  expect(captureDocument()).toEqual(original.document)
  expect(action.baseline.isDirty(captureDocument())).toBe(false)
  finish({ ...original, document: written })
  await saving
  expect(action.onSaved).toHaveBeenCalledExactlyOnceWith(written)
  expect(action.baseline.isDirty(captureDocument())).toBe(true)
  /**
   * Decline the replacement confirmation.
   * @returns False to keep the active document.
   */
  const confirm = vi.fn(() => false)
  action.confirmReplace.mockImplementation(
    () => !action.baseline.isDirty(captureDocument()) || confirm(),
  )
  expect(action.handleNewCanvas()).toBe(false)
  expect(confirm).toHaveBeenCalledOnce()
  expect(action.onLoaded).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(original.document)
})

it('does not rebind a named target when an ordinary document load finishes before its pending save', async () => {
  const action = setup(),
    original = localRecord()
  vi.mocked(createLocalDocument).mockResolvedValue(original)
  await action.handleSaveAs(original.name)
  action.onSaved.mockClear()
  let finish!: (record: LocalDocumentRecord) => void
  vi.mocked(updateLocalDocument).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  const saving = action.handleSaveCanvas()
  expect(action.handleNewCanvas()).toBe(true)
  finish(original)
  await saving
  expect(action.onSaved).not.toHaveBeenCalled()
  await action.handleSaveCanvas()
  expect(action.storage.setItem).toHaveBeenCalledOnce()
  expect(updateLocalDocument).toHaveBeenCalledOnce()
})
