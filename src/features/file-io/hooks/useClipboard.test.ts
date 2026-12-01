// @vitest-environment jsdom
import { createElement, useLayoutEffect } from 'react'
import { mount } from '../../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../../fixtures/assertions'
import { createSplitterData } from '@/features/calculation/splitter'
import { readCanvasDocument } from '../canvasDocument'
import type {
  AuthorizedDocumentOperation,
  DocumentOperationResult,
} from '@/common/types/documentOperation'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { createHistory } from '@/common/utils/history'
import { captureDocument } from '../captureDocument'
import { createBlankDocument } from '../createBlankDocument'
import { encodeCanvasDocument, type ParsedCanvasDocument } from '../canvasDocument'
import { afterEach, expect, it, vi } from 'vitest'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { useClipboard as useActualClipboard } from './useClipboard'

/** Render clipboard contracts with real hooks while controlling external ports.
 * @param parameters - Hook dependencies.
 * @returns Mounted clipboard commands.
 */
function createClipboard(
  parameters: Omit<Parameters<typeof useActualClipboard>[0], 'runDocumentOperation'>,
) {
  let commands: ReturnType<typeof useActualClipboard> | undefined
  /** Publish commands after React commits the mounted hook.
   * @returns No visible content.
   */
  function ClipboardHarness() {
    const current = useActualClipboard({ ...parameters, runDocumentOperation })
    useLayoutEffect(() => {
      commands = current
    }, [current])
    return null
  }
  mount(createElement(ClipboardHarness))
  return fixtureValue(commands)
}

const documentIdentity = {}
/** Provide an immediate guard for synchronous clipboard contract tests.
 * @param parameters - Clipboard dependencies and optional application boundary.
 * @returns Clipboard operations.
 */
type ClipboardTestParameters = Omit<
  Parameters<typeof createClipboard>[0],
  'commitEdit' | 'getDocumentIdentity' | 'requestDocumentEdit'
> &
  Partial<
    Pick<
      Parameters<typeof createClipboard>[0],
      'commitEdit' | 'getDocumentIdentity' | 'requestDocumentEdit'
    >
  > & { takeSnapshot?: () => void }
/**
 * Supply synchronous document edits and snapshot tracking in hook tests.
 * @param props - Optional overrides for the test adapters.
 * @param props.takeSnapshot - Optional history observer called before the clipboard edit.
 * @returns The clipboard operations with the supplied test adapters.
 */
const useClipboard = ({ takeSnapshot, ...parameters }: ClipboardTestParameters) =>
  createClipboard({
    /**
     * Supply the stable fixture document identity to clipboard edits.
     * @returns The fixture's document identity.
     */
    getDocumentIdentity: () => documentIdentity,
    /**
     * Apply document edits immediately in synchronous hook tests.
     * @param action - Edit callback supplied by the hook.
     * @returns {void} Runs the requested edit.
     */
    requestDocumentEdit: action => action(),
    /**
     * Capture history before applying a clipboard edit in the fixture.
     * @param action - Edit callback supplied by the hook.
     */
    commitEdit: action => {
      takeSnapshot?.()
      action()
    },
    ...parameters,
  })

/** Exercise preparation with an immediate authorized commit; application arbitration has its own real integration suite.
 * @param operation - Feature preparation at the injected application boundary.
 * @returns The synchronous commit result.
 */
async function runDocumentOperation<T>(
  operation: AuthorizedDocumentOperation<T>,
): Promise<DocumentOperationResult<T>> {
  let result: { value: T } | undefined
  await operation.prepare(commit => {
    operation.verify()
    result = { value: commit() }
  })
  return { status: 'committed', ...fixtureValue(result) }
}

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  registry: useGlobalResourceTable.getState(),
  settings: useSettingsStore.getState(),
}
afterEach(() => {
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
  useSettingsStore.setState(initial.settings, true)
  useGlobalResourceTable.setState(initial.registry, true)
})

const originalActEnvironment = Object.getOwnPropertyDescriptor(
  globalThis,
  'IS_REACT_ACT_ENVIRONMENT',
)
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

for (const cycle of [1, 2]) {
  it(`preserves the act environment and navigator through automatic unmount (cycle ${cycle})`, ({
    onTestFinished,
  }) => {
    expect(Object.getOwnPropertyDescriptor(globalThis, 'navigator')).toEqual(originalNavigator)
    const clipboard = { readText: vi.fn<Clipboard['readText']>().mockResolvedValue('') }
    vi.stubGlobal('navigator', { clipboard })
    const cleanup = vi.fn<(environment: unknown, port: Clipboard | undefined) => void>()
    /** Observe the real root's cleanup before the helper restores global ports.
     * @returns A visible marker for the mounted root.
     */
    function CleanupProbe() {
      useLayoutEffect(
        () => () => {
          cleanup(Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT'), navigator.clipboard)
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
      expect(Object.getOwnPropertyDescriptor(globalThis, 'navigator')).toEqual(originalNavigator)
      expect(document.body.childNodes).toHaveLength(0)
      expect(cleanup.mock.calls).toEqual([[true, clipboard]])
    })
  })
}

/** Use the real copy contract to prepare a valid delayed external read.
 * @param requestDocumentEdit - Application draft-resolution boundary.
 * @returns Operations, deferred reads and a document switch.
 */
async function deferredPaste(
  requestDocumentEdit: (action: () => void) => void = action => action(),
) {
  let identity = {}
  const reads: Array<(text: string) => void> = []
  const writeText = vi.fn<Clipboard['writeText']>().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText,
      /**
       * Collect pending browser reads for manual resolution by the test.
       * @returns A promise the test can resolve with clipboard text.
       */
      readText: () =>
        new Promise<string>(resolve => {
          reads.push(resolve)
        }),
    },
  })
  const nodesRef = {
    current: [
      {
        id: 'local',
        type: 'sourceNode' as const,
        position: { x: 0, y: 0 },
        selected: true,
        data: { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }] },
      },
    ] as Node[],
  }
  const setNodes = vi.fn(),
    takeSnapshot = vi.fn()
  const operations = createClipboard({
    nodesRef,
    edgesRef: { current: [] },
    setNodes,
    setEdges: vi.fn(),
    /**
     * Record the current fixture before invoking the clipboard mutation.
     * @param action - Mutation prepared by the clipboard operation.
     */
    commitEdit: action => {
      takeSnapshot()
      action()
    },
    onDeleteSelected: vi.fn(),
    /**
     * Read the replaceable fixture identity to detect a document switch.
     * @returns The document identity active at the time of the call.
     */
    getDocumentIdentity: () => identity,
    requestDocumentEdit,
  })
  await operations.handleCopy()
  return {
    ...operations,
    nodesRef,
    setNodes,
    takeSnapshot,
    reads,
    text: fixtureValue(writeText.mock.calls[0])[0],
    /** Replace the document identity to invalidate any pending clipboard operation. */
    switchDocument: () => {
      identity = {}
    },
  }
}

it('does not paste into a replacement document with identical model inputs', async () => {
  const action = await deferredPaste()
  const pending = action.handlePaste()
  action.switchDocument()
  fixtureValue(action.reads[0])(action.text)
  await pending
  expect(action.setNodes).not.toHaveBeenCalled()
  expect(action.takeSnapshot).not.toHaveBeenCalled()
})

it('ignores an older clipboard read after a newer paste completes', async () => {
  const action = await deferredPaste()
  const first = action.handlePaste(),
    second = action.handlePaste()
  fixtureValue(action.reads[1])(action.text)
  await second
  fixtureValue(action.reads[0])(action.text)
  await first
  expect(action.takeSnapshot).toHaveBeenCalledOnce()
  expect(action.nodesRef.current).toHaveLength(2)
})

it('rejects malformed external clipboard data before taking history or mutating the canvas', async () => {
  vi.stubGlobal('navigator', {
    clipboard: {
      /**
       * Supply an incomplete graph to test invalid clipboard input.
       * @returns A promise resolving to the malformed graph JSON.
       */
      readText: () => Promise.resolve(JSON.stringify({ nodes: [{}], edges: [] })),
    },
  })
  vi.stubGlobal('alert', vi.fn())
  const setNodes = vi.fn(),
    takeSnapshot = vi.fn()
  const { handlePaste } = useClipboard({
    nodesRef: { current: [] },
    edgesRef: { current: [] },
    setNodes,
    setEdges: vi.fn(),
    takeSnapshot,
    onDeleteSelected: vi.fn(),
  })
  await handlePaste()
  expect(setNodes).not.toHaveBeenCalled()
  expect(takeSnapshot).not.toHaveBeenCalled()
  expect(alert).toHaveBeenCalled()
})

it('rejects cutting part of a fixed-ratio group before writing clipboard or deleting nodes', async () => {
  const previous = useCanvasStore.getState().networkConfiguration
  const writeText = vi.fn(),
    onDeleteSelected = vi.fn()
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  vi.stubGlobal('alert', vi.fn())
  const policy = {
    scopeId: 'document',
    busId: 'default',
    semantics: { kind: 'flow' as const },
    boundary: {
      kind: 'delivery' as const,
      mode: 'maximize' as const,
      amount: 0,
      capacity: null,
      objective: { priority: 0, weight: 1, scale: 1, ratioGroup: 'all-three', ratio: 1 },
    },
  }
  const nodes = ['a', 'b', 'c'].map(id => ({
    id,
    type: 'targetNode' as const,
    position: { x: 0, y: 0 },
    selected: id !== 'c',
    data: { ports: [{ portId: 'p', category: 'item', id: 'plate', amount: 1 }] },
  }))
  useCanvasStore.getState().setNetworkConfiguration({
    version: 1,
    machines: {},
    ports: Object.fromEntries(nodes.map(node => [JSON.stringify([node.id, 'p']), policy])),
  })
  try {
    const { handleCut } = useClipboard({
      nodesRef: { current: nodes },
      edgesRef: { current: [] },
      setNodes: vi.fn(),
      setEdges: vi.fn(),
      takeSnapshot: vi.fn(),
      onDeleteSelected,
    })
    await handleCut()
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('all fixed-ratio group members'))
    expect(onDeleteSelected).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
  } finally {
    useCanvasStore.getState().setNetworkConfiguration(previous)
  }
})

it('copies solved splitter configuration without carrying transient throughput into the new document', async () => {
  const writeText = vi.fn<Clipboard['writeText']>().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const data = {
    ...createSplitterData({ category: 'item', id: 'ore' }),
    port_throughputs: { old: 10 },
    actual_amounts: { old: 10 },
  }
  const node = {
    id: 'f',
    type: 'splitterNode' as const,
    position: { x: 0, y: 0 },
    selected: true,
    data,
  }
  const { handleCopy } = useClipboard({
    nodesRef: { current: [node] },
    edgesRef: { current: [] },
    setNodes: vi.fn(),
    setEdges: vi.fn(),
    takeSnapshot: vi.fn(),
    onDeleteSelected: vi.fn(),
  })
  await handleCopy()
  const copied: unknown = JSON.parse(fixtureValue(writeText.mock.calls[0])[0])
  expect(copied).toMatchObject({
    ui: { nodes: [{ id: 'f', type: 'splitterNode', data: { capacity: null } }] },
  })
  expect(copied).not.toHaveProperty('ui.nodes.0.data.port_throughputs')
  expect(copied).not.toHaveProperty('ui.nodes.0.data.actual_amounts')
  expect(() => readCanvasDocument(copied).document).not.toThrow()
  expect(data.port_throughputs.old).toBe(10)
})

it('reads a newer system clipboard document ahead of an existing internal copy', async () => {
  vi.stubGlobal('alert', vi.fn())
  const writeText = vi.fn<Clipboard['writeText']>().mockResolvedValue(undefined)
  const readText = vi.fn<Clipboard['readText']>()
  vi.stubGlobal('navigator', { clipboard: { writeText, readText } })
  const nodesRef = {
    current: [
      {
        id: 'local',
        type: 'sourceNode' as const,
        position: { x: 0, y: 0 },
        selected: true,
        data: {
          label: 'Internal copy',
          ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }],
        },
      },
    ] as Node[],
  }
  const takeSnapshot = vi.fn()
  const { handleCopy, handlePaste } = useClipboard({
    nodesRef,
    edgesRef: { current: [] },
    setNodes: vi.fn(),
    setEdges: vi.fn(),
    takeSnapshot,
    onDeleteSelected: vi.fn(),
  })
  await handleCopy()
  const text = fixtureValue(writeText.mock.calls[0])[0]
  const copied: unknown = JSON.parse(text)
  expect(copied).toHaveProperty('ui.nodes.0.data.label', 'Internal copy')
  readText.mockResolvedValue(text.replace('"label":"Internal copy"', '"label":"System copy"'))
  await handlePaste()
  expect(vi.mocked(alert).mock.calls).toEqual([])
  expect(readText).toHaveBeenCalledOnce()
  expect(nodesRef.current.at(-1)?.data.label).toBe('System copy')
  expect(takeSnapshot).toHaveBeenCalledOnce()
})

it.each(['denied', 'missing-api'] as const)(
  'falls back to the internal copy when system clipboard reading is %s',
  async mode => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn() } })
    const nodesRef = {
      current: [
        {
          id: 'local',
          type: 'sourceNode' as const,
          position: { x: 0, y: 0 },
          selected: true,
          data: {
            label: 'Internal copy',
            ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }],
          },
        },
      ] as Node[],
    }
    const takeSnapshot = vi.fn()
    const { handleCopy, handlePaste } = useClipboard({
      nodesRef,
      edgesRef: { current: [] },
      setNodes: vi.fn(),
      setEdges: vi.fn(),
      takeSnapshot,
      onDeleteSelected: vi.fn(),
    })
    await handleCopy()
    vi.stubGlobal(
      'navigator',
      mode === 'denied'
        ? { clipboard: { readText: vi.fn().mockRejectedValue(new Error('Permission denied')) } }
        : {},
    )
    await handlePaste()
    expect(nodesRef.current).toHaveLength(2)
    expect(fixtureValue(nodesRef.current[1]).data.label).toBe('Internal copy')
    expect(takeSnapshot).toHaveBeenCalledOnce()
  },
)

it.each(['', 'plain text', JSON.stringify({ nodes: [{}], edges: [] })])(
  'does not revive an old internal copy after a successful system read of invalid text %j',
  async text => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn(), readText: vi.fn().mockResolvedValue(text) },
    })
    vi.stubGlobal('alert', vi.fn())
    const nodesRef = {
      current: [
        {
          id: 'local',
          type: 'sourceNode' as const,
          position: { x: 0, y: 0 },
          selected: true,
          data: {
            label: 'Old copy',
            ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }],
          },
        },
      ] as Node[],
    }
    const setNodes = vi.fn(),
      setEdges = vi.fn(),
      takeSnapshot = vi.fn()
    const { handleCopy, handlePaste } = useClipboard({
      nodesRef,
      edgesRef: { current: [] },
      setNodes,
      setEdges,
      takeSnapshot,
      onDeleteSelected: vi.fn(),
    })
    await handleCopy()
    const before = structuredClone(nodesRef.current)
    const configuration = structuredClone(useCanvasStore.getState().networkConfiguration)
    await handlePaste()
    expect(alert).toHaveBeenCalled()
    expect(nodesRef.current).toEqual(before)
    expect(useCanvasStore.getState().networkConfiguration).toEqual(configuration)
    expect(setNodes).not.toHaveBeenCalled()
    expect(setEdges).not.toHaveBeenCalled()
    expect(takeSnapshot).not.toHaveBeenCalled()
  },
)

it('duplicates selected group membership with independent identities and one undo checkpoint', () => {
  const previous = useCanvasStore.getState()
  try {
    previous.resetCanvas()
    const nodes: Node[] = ['a', 'b', 'c'].map(id => ({
      id,
      type: 'sourceNode' as const,
      selected: id !== 'c',
      position: { x: 0, y: 0 },
      data: { ports: [{ portId: `port-${id}`, category: 'item', id: 'ore', amount: 1 }] },
    }))
    useCanvasStore.getState().setNodes(nodes)
    useCanvasStore.getState().setGroups([{ id: 'group', name: 'Area', nodeIds: ['a', 'b', 'c'] }])
    const nodesRef = { current: nodes },
      edgesRef = { current: [] }
    const takeSnapshot = vi.fn()
    const clipboard = useClipboard({
      nodesRef,
      edgesRef,
      setNodes: useCanvasStore.getState().setNodes,
      setEdges: useCanvasStore.getState().setEdges,
      takeSnapshot,
      onDeleteSelected: vi.fn(),
    })
    clipboard.handleDuplicate()
    const state = useCanvasStore.getState()
    expect(takeSnapshot).toHaveBeenCalledOnce()
    expect(state.nodes).toHaveLength(5)
    expect(state.groups).toHaveLength(2)
    expect(state.groups[0]).toEqual({ id: 'group', name: 'Area', nodeIds: ['a', 'b', 'c'] })
    expect(fixtureValue(state.groups[1]).id).not.toBe('group')
    expect(fixtureValue(state.groups[1]).nodeIds).toEqual(state.nodes.slice(3).map(node => node.id))
  } finally {
    useCanvasStore.setState(previous, true)
  }
})

/** Make a subgraph with relevant metadata and unrelated declarations in the same unit environment.
 * @returns A complete validated-shape source document.
 */
function sourceDocument(): ParsedCanvasDocument {
  const source = createBlankDocument()
  source.registry.categories.custom = {
    id: 'custom',
    displayName: 'Custom resources',
    base_unit: '个',
    themeColor: '#123456',
    preferred_time_base: 'per_cycle',
  }
  source.registry.categories.unused = {
    ...fixtureValue(source.registry.categories.custom),
    id: 'unused',
  }
  source.registry.overrides['custom:ore'] = { unit_override: '个' }
  source.registry.overrides['unused:ore'] = { unit_override: 'EU' }
  source.registry.entries['custom:ore'] = { fullId: 'custom:ore', displayName: 'Named ore' }
  source.registry.entries['unused:ore'] = { fullId: 'unused:ore', displayName: 'Unused ore' }
  source.ui.nodes = [
    {
      id: 'source',
      type: 'sourceNode' as const,
      selected: true,
      position: { x: 0, y: 0 },
      data: {
        mode: 'infinite',
        ports: [
          {
            portId: 'p',
            category: 'custom',
            id: 'ore',
            amount: 1,
            unit: [{ baseUnitId: 'item', exponent: 1 }],
          },
        ],
      },
    },
  ]
  return source
}

/** Bind external clipboard input to the real document history, including rollback.
 * @param source - Copied source declarations and nodes.
 * @returns Operations, graph refs and the actual history controller.
 */
function createTransfer(source: ParsedCanvasDocument) {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  useSettingsStore.getState().setEnvironment(source.environment)
  useGlobalResourceTable.getState().restore(createBlankDocument().registry)
  vi.stubGlobal('navigator', {
    clipboard: {
      /**
       * Expose an encoded canvas document through the browser clipboard adapter.
       * @returns A promise resolving to the encoded source document.
       */
      readText: () => Promise.resolve(JSON.stringify(encodeCanvasDocument(source))),
    },
  })
  vi.stubGlobal('alert', vi.fn())
  const nodesRef = { current: [] as Node[] },
    edgesRef = { current: [] as import('reactflow').Edge[] }
  const history = createHistory({
    /**
     * Capture the canvas and recipe state around the clipboard operation.
     * @returns The active document snapshot.
     */
    capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
    /**
     * Restore the document and synchronize the canvas references used by the clipboard hook.
     * @param snapshot - Snapshot to restore during a history action.
     */
    restore: snapshot => {
      restoreSnapshot(snapshot)
      useCanvasStore.getState().setNodes(snapshot.nodes)
      useCanvasStore.getState().setEdges(snapshot.edges)
      nodesRef.current = snapshot.nodes
      edgesRef.current = snapshot.edges
    },
  })
  /**
   * Apply pasted edges to the real canvas store.
   * @param edges - Replacement edge collection containing the pasted connections.
   * @returns {void}
   */
  const setEdges = vi.fn((edges: import('reactflow').Edge[]) =>
    useCanvasStore.getState().setEdges(edges),
  )
  const commitEdit = vi.fn(history.commit)
  const operations = createClipboard({
    nodesRef,
    edgesRef,
    /**
     * Update the real canvas store during the clipboard history test.
     * @param nodes - Replacement canvas nodes.
     * @returns {void} Applies the node update to the store.
     */
    setNodes: nodes => useCanvasStore.getState().setNodes(nodes),
    setEdges,
    commitEdit,
    onDeleteSelected: vi.fn(),
    /**
     * Supply the persistent fixture document identity for successive clipboard edits.
     * @returns The fixture's shared document identity.
     */
    getDocumentIdentity: () => documentIdentity,
    /**
     * Call the prepared clipboard action synchronously.
     * @param action - Clipboard edit callback.
     * @returns {void} Runs the prepared clipboard edit.
     */
    requestDocumentEdit: action => action(),
  })
  return { ...operations, nodesRef, edgesRef, history, commitEdit, setEdges }
}

it.each([2, 3, 4, 5, 6, 7, 8])(
  'rejects unsupported clipboard document version %s without committing an edit',
  async version => {
    const source = sourceDocument(),
      action = createTransfer(source)
    const before = captureDocument()
    vi.stubGlobal('navigator', {
      clipboard: {
        /**
         * Supply an encoded clipboard source with the version under test.
         * @returns A promise resolving to source document JSON with the test version.
         */
        readText: () =>
          Promise.resolve(JSON.stringify({ ...encodeCanvasDocument(source), version })),
      },
    })
    await action.handlePaste()
    expect(alert).toHaveBeenCalled()
    expect(action.commitEdit).not.toHaveBeenCalled()
    expect(action.history.canUndo()).toBe(false)
    expect(captureDocument()).toEqual(before)
  },
)

it('pastes only relevant category, entry and unit overrides and restores them with one undo', async () => {
  const source = sourceDocument(),
    action = createTransfer(source)
  const before = captureDocument()
  await action.handlePaste()
  const registry = useGlobalResourceTable.getState()
  expect(registry.categories.custom).toEqual(source.registry.categories.custom)
  expect(registry.entries['custom:ore']).toEqual(source.registry.entries['custom:ore'])
  expect(registry.overrides['custom:ore']).toEqual(source.registry.overrides['custom:ore'])
  expect(registry.categories.unused).toBeUndefined()
  expect(registry.entries['unused:ore']).toBeUndefined()
  expect(registry.overrides['unused:ore']).toBeUndefined()
  expect(action.commitEdit).toHaveBeenCalledOnce()
  expect(action.nodesRef.current).toHaveLength(1)
  action.history.undo()
  expect(captureDocument()).toEqual(before)
  expect(action.history.canUndo()).toBe(false)
  action.history.redo()
  expect(fixtureValue(useGlobalResourceTable.getState().entries['custom:ore']).displayName).toBe(
    'Named ore',
  )
  expect(useCanvasStore.getState().nodes).toHaveLength(1)
})

it.each(['category', 'override'] as const)(
  'keeps current %s presentation and still pastes structured units',
  async kind => {
    const source = sourceDocument(),
      action = createTransfer(source)
    const target = createBlankDocument().registry
    if (kind === 'category')
      target.categories.custom = {
        ...fixtureValue(source.registry.categories.custom),
        base_unit: 'mB',
      }
    else target.overrides['custom:ore'] = { unit_override: 'EU' }
    useGlobalResourceTable.getState().restore(target)
    await action.handlePaste()
    expect(alert).not.toHaveBeenCalled()
    expect(useCanvasStore.getState().nodes).toHaveLength(1)
    expect(
      useGlobalResourceTable.getState()[kind === 'category' ? 'categories' : 'overrides'][
        kind === 'category' ? 'custom' : 'custom:ore'
      ],
    ).toEqual(
      target[kind === 'category' ? 'categories' : 'overrides'][
        kind === 'category' ? 'custom' : 'custom:ore'
      ],
    )
    expect(action.commitEdit).toHaveBeenCalledOnce()
  },
)

it('rolls back registry and graph together when a paste write fails', async () => {
  const action = createTransfer(sourceDocument())
  const before = captureDocument()
  action.setEdges.mockImplementationOnce(() => {
    throw new Error('Failed graph write')
  })
  await action.handlePaste()
  expect(alert).toHaveBeenCalledWith('Failed graph write')
  expect(captureDocument()).toEqual(before)
  expect(action.nodesRef.current).toEqual([])
  expect(action.history.canUndo()).toBe(false)
})

it('copies only related declarations and duplicates within a document without presentation conflicts', async () => {
  const source = sourceDocument(),
    action = createTransfer(source)
  useGlobalResourceTable.getState().restore(source.registry)
  useCanvasStore.getState().setNodes(source.ui.nodes)
  action.nodesRef.current = source.ui.nodes
  const writeText = vi.fn<Clipboard['writeText']>().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await action.handleCopy()
  const raw: unknown = JSON.parse(fixtureValue(writeText.mock.calls[0])[0])
  const copied = readCanvasDocument(raw).document
  expect(Object.keys(copied.registry.categories)).toEqual(['custom'])
  expect(Object.keys(copied.registry.entries)).toEqual(['custom:ore'])
  expect(Object.keys(copied.registry.overrides)).toEqual(['custom:ore'])
  action.handleDuplicate()
  expect(alert).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().nodes).toHaveLength(2)
  expect(action.history.canUndo()).toBe(true)
})

it('carries declarations for recipe-type generated utility ports when copying a recipe', async () => {
  const source = sourceDocument(),
    action = createTransfer(source)
  const recipe = {
    recipe_id: 'electric',
    machine_name: 'Electric machine',
    system: 'gregtech',
    recipe_type_id: 'gt_electric',
    recipe_type_parameters: { eu_per_tick: 32 },
    inputs: [],
    outputs: [],
    duration_seconds: 1,
    mode: 'auto' as const,
    metadata: {},
  }
  source.registry.entries['energy:gt_eu'] = {
    fullId: 'energy:gt_eu',
    displayName: 'Named electric utility',
  }
  useGlobalResourceTable.getState().restore(source.registry)
  useRecipeStore.getState().setRecipe('electric', recipe)
  const nodes = [
    {
      id: 'electric',
      type: 'recipeNode' as const,
      selected: true,
      position: { x: 0, y: 0 },
      data: recipe,
    },
  ]
  useCanvasStore.getState().setNodes(nodes)
  action.nodesRef.current = nodes
  const writeText = vi.fn<Clipboard['writeText']>().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await action.handleCopy()
  const raw: unknown = JSON.parse(fixtureValue(writeText.mock.calls[0])[0])
  const copied = readCanvasDocument(raw).document
  expect(fixtureValue(copied.registry.entries['energy:gt_eu']).displayName).toBe(
    'Named electric utility',
  )
  expect(copied.registry.categories.energy).toEqual(source.registry.categories.energy)
  expect(copied.registry.categories.custom).toBeUndefined()
})
