// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { act, useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  mount,
  eventually,
  change,
  click,
  key,
  button,
  required,
} from '../../../tests/helpers/reactDom'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { fixtureValue } from '../../../fixtures/assertions'
import { RecipeEditor } from '@/features/recipe/components/RecipeEditor'
import { RecipeLibraryPanel } from '@/features/recipe-library/RecipeLibraryPanel'
import { useCanvasOperations } from '@/features/canvas/hooks/useCanvasOperations'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import { readCanvasDocument } from '@/features/file-io/canvasDocument'
import { readLocalDocument, listLocalDocuments } from '@/features/file-io/localDocuments'
import { commitRecipeEditor, captureNodeEditor } from '../editors/editorCommit'
import { t } from '@/common/i18n'
import { useEditorGuard } from '../workspace/useEditorGuard'
import { RecoverySnapshotsDialog } from '../workspace/RecoverySnapshotsDialog'
import { useFileIO } from '@/features/file-io/hooks/useFileIO'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { createLocalDocument, updateLocalDocument } from '@/features/file-io/localDocuments'
import { saveDocumentRecovery } from '@/features/file-io/documentRecovery'
import { documentKey } from '@/common/utils/saveBaseline'
import { db } from '../../../tests/helpers/documentDatabase'
import { runAuthorizedDocumentOperation } from './authorizedDocumentOperation'
import { instantiateLibrarySelection } from './instantiateLibrarySelection'
import { previewRecipeInstantiation } from '@/features/recipe-library/instantiation'
import { parseRecipePackage } from '@/features/recipe-library/recipePackage'
import {
  commitRecipeImport,
  currentLibraryEntries,
  previewRecipeImport,
  readRecipeLibrary,
} from '@/features/recipe-library/library'
import exampleJson from '../../../fixtures/recipes/basic-library.json?raw'

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  settings: useSettingsStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
let guard: ReturnType<typeof useEditorGuard>,
  io: ReturnType<typeof useFileIO>,
  canvasOperations: ReturnType<typeof useCanvasOperations>,
  commit: (action: () => void) => void
let identity = {},
  failCommit = false
const applied = vi.fn(),
  closed = vi.fn()
/** Mount real document owners with optional editor, library and recovery views.
 * @param props - Views to include in the integration root.
 * @param props.recovery - Show the recovery dialog.
 * @param props.editing - Show the recipe editor.
 * @param props.library - Show the recipe library.
 * @returns Document controls sharing the real guard and history transaction.
 */
function Harness({
  recovery = false,
  editing = false,
  library = false,
}: {
  recovery?: boolean
  editing?: boolean
  library?: boolean
}) {
  const canvas = useCanvasStore()
  const currentGuard = useEditorGuard()
  const nodesRef = useRef(canvas.nodes),
    edgesRef = useRef(canvas.edges),
    fileInputRef = useRef<HTMLInputElement>(null)
  const history = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  /**
   * Run the test mutation in history and optionally inject a commit failure.
   * @param action - Mutation supplied by the test.
   * @returns {void}
   */
  const currentCommit = (action: () => void) =>
    history.commitEdit(() => {
      action()
      if (failCommit) throw new Error('write failed after mutation')
    })
  const operations = useCanvasOperations({
    takeSnapshot: history.takeSnapshot,
    /**
     * Return the origin as the mocked viewport center.
     * @returns Coordinate pair at the origin.
     */
    getViewportCenter: () => ({ x: 0, y: 0 }),
  })
  const baseline = useRef(captureNodeEditor('r')?.baseline ?? null)
  const currentIO = useFileIO({
    storageKey: 'integration-22',
    nodesRef,
    edgesRef,
    fileInputRef,
    setNodes: canvas.setNodes,
    setEdges: canvas.setEdges,
    commitEdit: currentCommit,
    /**
     * Approve replacement in the document fixture.
     * @returns Confirmation that replacement can proceed.
     */
    confirmReplace: () => true,
    /** Advance the fixture identity and reset its edit guard on load. */
    onLoaded: () => {
      identity = {}
      currentGuard.reset()
    },
    /** Provide a no-op saved-document notification. */
    onSaved: () => {},
    /**
     * Pass fixture nodes through local file loading without normalization.
     * @param node - Graph node being loaded.
     * @returns The supplied node.
     */
    normalizeCanvasNode: node => node,
    resetSystemStats: canvas.resetCalculationState,
    /**
     * Expose the current mocked document identity.
     * @returns Current identity token.
     */
    getDocumentIdentity: () => identity,
    requestDocumentEdit: currentGuard.request,
    /**
     * Run the operation through the test document guard.
     * @param operation - Operation submitted by the fixture.
     * @returns Promise for the committed or cancelled outcome.
     */
    runDocumentOperation: operation =>
      runAuthorizedDocumentOperation(currentGuard.request, {
        ...operation,
        signal: operation.signal
          ? AbortSignal.any([operation.signal, currentGuard.getSignal()])
          : currentGuard.getSignal(),
      }),
  })
  useLayoutEffect(() => {
    guard = currentGuard
    commit = currentCommit
    io = currentIO
    canvasOperations = operations
  })
  return (
    <>
      <input
        type="file"
        aria-label="Import document"
        ref={fileInputRef}
        onChange={currentIO.handleImportJson}
      />
      {editing && useRecipeStore.getState().recipes.r && (
        <RecipeEditor
          node={{ id: 'r', data: fixtureValue(useRecipeStore.getState().recipes.r) }}
          onClose={() => {}}
          onSave={(id, recipe) =>
            commitRecipeEditor(id, recipe, baseline.current, currentCommit, canvas.setNodes)
          }
        />
      )}
      {library && (
        <RecipeLibraryPanel
          getPosition={() => ({ x: 0, y: 0 })}
          onInstantiate={plan =>
            instantiateLibrarySelection(plan, {
              guard: currentGuard,
              /**
               * Expose the current mocked document identity.
               * @returns Current identity token.
               */
              getDocumentIdentity: () => identity,
              commit: currentCommit,
            })
          }
        />
      )}
      <button onClick={currentIO.handleExportJson}>Export document</button>
      {recovery ? (
        <RecoverySnapshotsDialog
          request={currentGuard.request}
          operationSignal={currentGuard.getSignal()}
          getDocumentIdentity={() => identity}
          onApply={applied}
          onClose={closed}
        />
      ) : null}
    </>
  )
}
/** Register a dirty editor whose save outcome controls deferred authorization.
 * @param save - Validation or asynchronous save result for this draft.
 * @returns The registered editor with observable dirty state.
 */
function draft(save: () => boolean | Promise<boolean> = () => false) {
  const editor = {
    dirty: true,
    /** Clear the fixture draft before the guard runs the pending action. */
    discard: () => {
      editor.dirty = false
    },
    save,
  }
  act(() => guard.register(editor))
  return editor
}
/** Run an action immediately while adopting its result and rejecting synchronous failures.
 * @param action - The original async callback body, including any returned thenable.
 * @returns Its completion without deferring the action to another microtask.
 */
function immediatePromise<T>(action: () => T | PromiseLike<T>): Promise<T> {
  return new Promise<T>(resolve => {
    resolve(action())
  })
}
beforeEach(async () => {
  await Promise.all([
    db.localDocuments.clear(),
    db.documentRecovery.clear(),
    db.recipeLibraryEntries.clear(),
    db.recipeLibraryHeads.clear(),
    db.recipeLibraryImports.clear(),
  ])
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  identity = {}
  failCommit = false
  applied.mockReset()
  closed.mockReset()
})
afterEach(() => {
  vi.restoreAllMocks()
  act(() => {
    useCanvasStore.setState(initial.canvas, true)
    useRecipeStore.setState(initial.recipes, true)
    useSettingsStore.setState(initial.settings, true)
    useGlobalResourceTable.setState(initial.registry, true)
  })
})
/** Start a real local open and retain its completion until draft arbitration finishes.
 * @returns The mounted view, source record and still-pending operation observation.
 */
async function pendingOpen() {
  const view = mount(<Harness />)
  const record = await createLocalDocument('stored source', captureDocument())
  draft()
  let outcome: unknown = 'pending'
  const result = io.handleOpenLocalDocument(record.id).then(
    value => {
      outcome = value
    },
    (error: unknown) => {
      outcome = error
    },
  )
  await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
  return {
    view,
    record,
    result,
    /**
     * Read the trace application outcome recorded by the test.
     * @returns Latest observed trace application outcome.
     */
    outcome: () => outcome,
  }
}
/** Dispatch a file selection and await the real reader without replacing its behavior.
 * @param document - Raw JSON payload, including deliberately malformed import fixtures.
 */
async function importDocument(document: unknown) {
  const readerPrototype: {
    /**
     * Stand in for the browser FileReader method in the import fixture.
     * @param file - File supplied to the reader.
     * @param encoding - Text encoding supplied by the import action.
     */
    readAsText: (this: FileReader, file: Blob, encoding?: string) => void
  } = FileReader.prototype
  const read = readerPrototype.readAsText
  let finished!: () => void
  const loaded = new Promise<void>(resolve => {
    finished = resolve
  })
  const observe = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (
    this: FileReader,
    file,
  ) {
    this.addEventListener('loadend', finished, { once: true })
    read.call(this, file)
  })
  try {
    const input = required<HTMLInputElement>('input[type="file"]')
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File([JSON.stringify(document)], 'incoming.json')],
    })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await loaded
    })
  } finally {
    observe.mockRestore()
  }
}
it.each(['reset', 'unmount', 'cancel', 'save-failed'] as const)(
  'settles real local open after %s without replacing inputs',
  async mode => {
    const operation = await pendingOpen(),
      before = captureDocument()
    await act(async () => {
      if (mode === 'reset') guard.reset()
      else if (mode === 'unmount') operation.view.unmount()
      else if (mode === 'cancel') guard.cancel()
      else await guard.save()
      await operation.result
    })
    expect(operation.outcome()).toBe(false)
    expect(captureDocument()).toEqual(before)
  },
)
it.each(['update', 'delete', 'identity'] as const)(
  'revalidates local source and document after deferred authorization: %s',
  async changeKind => {
    const operation = await pendingOpen(),
      before = captureDocument()
    if (changeKind === 'update') {
      const next = structuredClone(operation.record.document)
      next.environment.ticksPerSecond = 37
      await updateLocalDocument(operation.record.id, documentKey(operation.record.document), next)
    }
    if (changeKind === 'delete') await db.localDocuments.delete(operation.record.id)
    if (changeKind === 'identity') identity = {}
    await act(async () => {
      guard.discard()
      await operation.result
    })
    if (changeKind === 'update') {
      expect(operation.outcome()).toBe(true)
      expect(captureDocument().environment.ticksPerSecond).toBe(37)
    } else {
      expect(operation.outcome()).toBeInstanceOf(Error)
      expect(captureDocument()).toEqual(before)
    }
  },
)
it('rejects a competing local open without replacing the first guard owner', async () => {
  const operation = await pendingOpen()
  expect(await io.handleOpenLocalDocument(operation.record.id)).toBe(false)
  expect(guard.getSnapshot().asking).toBe(true)
  await act(async () => {
    guard.cancel()
    await operation.result
  })
  expect(operation.outcome()).toBe(false)
})
it.each(['local', 'file'] as const)(
  'allows the admitted local open to finish after a competing %s open is rejected',
  async competitor => {
    const operation = await pendingOpen()
    const other = structuredClone(operation.record.document)
    other.environment.ticksPerSecond = 41
    if (competitor === 'local') {
      const record = await createLocalDocument('competing source', other)
      expect(await io.handleOpenLocalDocument(record.id)).toBe(false)
    } else {
      await importDocument(other)
    }
    expect(guard.getSnapshot().asking).toBe(true)
    await act(async () => {
      guard.discard()
      await operation.result
    })
    expect(operation.outcome()).toBe(true)
    expect(captureDocument()).toEqual(operation.record.document)
  },
)
it('keeps an admitted file import valid when a competing local open is rejected', async () => {
  mount(<Harness />)
  const incoming = captureDocument(),
    other = structuredClone(incoming)
  incoming.environment.ticksPerSecond = 37
  other.environment.ticksPerSecond = 41
  const record = await createLocalDocument('competing source', other)
  draft()
  await importDocument(incoming)
  expect(guard.getSnapshot().asking).toBe(true)
  expect(await io.handleOpenLocalDocument(record.id)).toBe(false)
  act(() => guard.discard())
  expect(captureDocument()).toEqual(incoming)
})
it('commits exactly one of two local reads started before either can complete', async () => {
  mount(<Harness />)
  const first = captureDocument(),
    second = structuredClone(first)
  first.environment.ticksPerSecond = 37
  second.environment.ticksPerSecond = 41
  const records = await Promise.all([
    createLocalDocument('first', first),
    createLocalDocument('second', second),
  ])
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => {
      release = resolve
    }),
    started = new Promise<void>(resolve => {
      entered = resolve
    })
  const lock = db.transaction('rw', db.localDocuments, async () => {
    entered()
    await Dexie.waitFor(gate)
  })
  await started
  /**
   * Supply the original record to the document reader.
   * @param record - Record supplied by the persistence fixture.
   * @returns The same record to be validated by the operation.
   */
  const read = vi.fn((record: unknown) => record)
  db.localDocuments.hook('reading', read)
  await Dexie.ignoreTransaction(async () => {
    try {
      const reads = records.map(record => io.handleOpenLocalDocument(record.id))
      expect(read).not.toHaveBeenCalled()
      await act(async () => {
        release()
        await lock
        const outcomes = await Promise.all(reads)
        expect(outcomes.filter(Boolean)).toHaveLength(1)
        expect(captureDocument()).toEqual(outcomes[0] ? first : second)
        await db.localDocuments.count()
        for (const record of records)
          expect(read).toHaveBeenCalledWith(expect.objectContaining({ id: record.id }))
      })
    } finally {
      db.localDocuments.hook('reading').unsubscribe(read)
      release()
      await lock
    }
  })
})
it('rolls back a real local replacement transaction and permits retry', async () => {
  mount(<Harness />)
  const before = captureDocument(),
    next = structuredClone(before)
  next.environment.ticksPerSecond = 43
  const record = await createLocalDocument('transaction', next)
  failCommit = true
  await act(async () => {
    await expect(io.handleOpenLocalDocument(record.id)).rejects.toThrow('write failed')
  })
  expect(captureDocument()).toEqual(before)
  failCommit = false
  await act(async () => {
    expect(await io.handleOpenLocalDocument(record.id)).toBe(true)
  })
  expect(captureDocument()).toEqual(next)
})
it('settles reset during a real database read and ignores its late completion', async () => {
  mount(<Harness />)
  const record = await createLocalDocument('blocked read', captureDocument())
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => {
      release = resolve
    }),
    started = new Promise<void>(resolve => {
      entered = resolve
    })
  const lock = db.transaction('rw', db.localDocuments, async () => {
    entered()
    await Dexie.waitFor(gate)
  })
  await started
  await Dexie.ignoreTransaction(async () => {
    try {
      const result = io.handleOpenLocalDocument(record.id)
      act(() => guard.reset())
      expect(await result).toBe(false)
      release()
      await lock
      await act(async () => {
        await db.localDocuments.count()
      })
      expect(guard.getSnapshot().asking).toBe(false)
    } finally {
      release()
      await lock
    }
  })
})
/** Persist the fixture library and preview insertion from its real current entries.
 * @returns A detached plan for the reviewed library sources.
 */
async function libraryPlan() {
  const imported = parseRecipePackage(exampleJson).package
  if (!imported) throw new Error('missing fixture package')
  await commitRecipeImport(
    previewRecipeImport(imported, [], await readRecipeLibrary()),
    { 'crush-ore': 'accept', 'electric-smelting': 'accept' },
    false,
  )
  return previewRecipeInstantiation(currentLibraryEntries(await readRecipeLibrary()), {
    x: 0,
    y: 0,
  })
}
it.each(['delete', 'identity', 'reset', 'unmount', 'save-failed'] as const)(
  'settles a reviewed library insertion after %s',
  async mode => {
    const view = mount(<Harness />),
      plan = await libraryPlan(),
      before = captureDocument()
    draft()
    let rejected = Promise.resolve()
    act(() => {
      rejected = expect(
        instantiateLibrarySelection(plan, {
          guard,
          /**
           * Expose the current mocked document identity.
           * @returns Current identity token.
           */
          getDocumentIdentity: () => identity,
          commit,
        }),
      ).rejects.toThrow()
    })
    if (mode === 'delete') await db.recipeLibraryHeads.clear()
    if (mode === 'identity') identity = {}
    await act(async () => {
      if (mode === 'reset') guard.reset()
      else if (mode === 'unmount') view.unmount()
      else if (mode === 'save-failed') await guard.save()
      else guard.discard()
      await rejected
    })
    expect(captureDocument()).toEqual(before)
  },
)
it('rolls back insertion after a write failure and commits a valid retry once', async () => {
  mount(<Harness />)
  const plan = await libraryPlan(),
    before = captureDocument()
  failCommit = true
  await act(async () => {
    await expect(
      instantiateLibrarySelection(plan, {
        guard,
        /**
         * Expose the current mocked document identity.
         * @returns Current identity token.
         */
        getDocumentIdentity: () => identity,
        commit,
      }),
    ).rejects.toThrow('write failed')
  })
  expect(captureDocument()).toEqual(before)
  failCommit = false
  await act(async () => {
    await instantiateLibrarySelection(plan, {
      guard,
      /**
       * Expose the current mocked document identity.
       * @returns Current identity token.
       */
      getDocumentIdentity: () => identity,
      commit,
    })
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(plan.nodes.length)
})
/** Store and select the reviewed recovery snapshot through the real dialog.
 * @returns The mounted recovery view for lifetime checks.
 */
async function recoveryReady() {
  const now = '2026-10-27T00:00:00.000Z'
  await saveDocumentRecovery({
    id: 'reviewed',
    createdAt: now,
    updatedAt: now,
    reason: 'automatic',
    revision: 1,
    document: captureDocument(),
  })
  const view = mount(<Harness recovery />)
  await eventually(() => expect(document.querySelector('option[value=reviewed]')).not.toBeNull())
  change(required<HTMLSelectElement>('select'), 'reviewed')
  return view
}
/** Find the recovery dialog's final action without substituting its handler.
 * @returns The restore button.
 */
function restoreButton() {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('footer button'))
  const last = buttons.at(-1)
  if (!last) throw new Error('no restore button')
  return last
}
it.each(['reset', 'unmount'] as const)(
  'does not back up or apply a recovery read that outlives %s',
  async mode => {
    const view = await recoveryReady(),
      before = captureDocument()
    let release!: () => void, entered!: () => void
    const gate = new Promise<void>(resolve => {
        release = resolve
      }),
      started = new Promise<void>(resolve => {
        entered = resolve
      })
    const lock = db.transaction('rw', db.documentRecovery, async () => {
      entered()
      await Dexie.waitFor(gate)
    })
    await started
    /**
     * Supply the original record to the document reader.
     * @param record - Record supplied by the persistence fixture.
     * @returns The same record to be validated by the operation.
     */
    const read = vi.fn((record: unknown) => record)
    db.documentRecovery.hook('reading', read)
    await Dexie.ignoreTransaction(async () => {
      try {
        click(restoreButton())
        expect(required<HTMLSelectElement>('select').disabled).toBe(true)
        expect(read).not.toHaveBeenCalled()
        if (mode === 'unmount') view.unmount()
        else act(() => guard.reset())
        await act(async () => {
          release()
          await lock
          // This transaction runs after the queued source read, draining real storage work.
          expect(await db.documentRecovery.count()).toBe(1)
        })
        if (mode === 'reset') {
          await eventually(() => expect(restoreButton().disabled).toBe(false))
          expect(required('[role=alert]').textContent).toBeTruthy()
        }
        expect(applied).not.toHaveBeenCalled()
        expect(closed).not.toHaveBeenCalled()
        expect(captureDocument()).toEqual(before)
        expect(await db.documentRecovery.count()).toBe(1)
        expect(read).toHaveBeenCalledOnce()
      } finally {
        db.documentRecovery.hook('reading').unsubscribe(read)
        release()
        await lock
      }
    })
  },
)
it.each(['delete', 'update', 'identity'] as const)(
  'preserves recovery inputs after reviewed source/document %s',
  async mode => {
    await recoveryReady()
    const before = captureDocument()
    draft()
    click(restoreButton())
    if (mode === 'delete') await db.documentRecovery.delete('reviewed')
    if (mode === 'update') await db.documentRecovery.update('reviewed', { revision: 2 })
    if (mode === 'identity') identity = {}
    act(() => guard.discard())
    await eventually(() => expect(required('[role=alert]')).toBeTruthy())
    expect(applied).not.toHaveBeenCalled()
    expect(captureDocument()).toEqual(before)
  },
)
it('does not replace recovery inputs when the real database rejects the backup', async () => {
  await recoveryReady()
  const before = captureDocument()
  /**
   * Simulate a persistence failure while writing a pre-restore backup.
   * @param _key - Storage key passed by the backup writer.
   * @param record - Recovery record passed to persistence.
   * @param record.reason - Why the recovery record was written.
   */
  const failBackup = (_key: unknown, record: { reason: string }) => {
    if (record.reason === 'before_restore') throw new Error('backup storage failure')
  }
  db.documentRecovery.hook('creating', failBackup)
  try {
    click(restoreButton())
    await eventually(() =>
      expect(required('[role=alert]').textContent).toContain('backup storage failure'),
    )
    expect(applied).not.toHaveBeenCalled()
    expect(captureDocument()).toEqual(before)
    expect(await db.documentRecovery.count()).toBe(1)
  } finally {
    db.documentRecovery.hook('creating').unsubscribe(failBackup)
  }
  click(restoreButton())
  await eventually(() => expect(applied).toHaveBeenCalledOnce())
  expect(await db.documentRecovery.count()).toBe(2)
})

it.each(['busy', 'unmount', 'cancel', 'save-failed'] as const)(
  'settles recovery authorization after a real backup: %s',
  async mode => {
    const view = await recoveryReady(),
      before = captureDocument(),
      other = vi.fn()
    /**
     * Introduce a draft during the pre-restore backup phase of the test.
     * @param _key - Storage key passed by the backup writer.
     * @param record - Recovery record passed to persistence.
     * @param record.reason - Why the recovery record was written.
     */
    const startDraft = (_key: unknown, record: { reason: string }) => {
      if (record.reason !== 'before_restore') return
      draft()
      if (mode === 'busy')
        act(() => {
          guard.request(other)
        })
    }
    db.documentRecovery.hook('creating', startDraft)
    try {
      click(restoreButton())
      await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
      // The backup commit precedes the second authorization. Wait for storage, not a timer.
      await eventually(() =>
        expect(document.querySelector('select')?.disabled).toBe(mode !== 'busy'),
      )
      if (mode === 'busy') {
        expect(other).not.toHaveBeenCalled()
        act(() => guard.cancel())
      } else if (mode === 'unmount') view.unmount()
      else if (mode === 'cancel') act(() => guard.cancel())
      else
        await act(async () => {
          await guard.save()
        })
      await eventually(() => expect(guard.getSnapshot().asking).toBe(false))
      expect(applied).not.toHaveBeenCalled()
      expect(captureDocument()).toEqual(before)
      if (mode === 'cancel' || mode === 'save-failed')
        await eventually(() => expect(closed).toHaveBeenCalledOnce())
    } finally {
      db.documentRecovery.hook('creating').unsubscribe(startDraft)
    }
  },
)
it('rereads a reviewed library source after a new draft appears during the real database read', async () => {
  mount(<Harness />)
  const plan = await libraryPlan(),
    before = captureDocument()
  let result: ReturnType<typeof instantiateLibrarySelection> = Promise.resolve()
  await act(async () => {
    result = instantiateLibrarySelection(plan, {
      guard,
      /**
       * Expose the current mocked document identity.
       * @returns Current identity token.
       */
      getDocumentIdentity: () => identity,
      commit,
    })
    draft()
    await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
  })
  const changed = exampleJson.replace('"duration_seconds": 2', '"duration_seconds": 10')
  expect(changed).not.toBe(exampleJson)
  const imported = parseRecipePackage(changed).package
  if (!imported) throw new Error('missing fixture package')
  await commitRecipeImport(
    previewRecipeImport(imported, [], await readRecipeLibrary()),
    { 'crush-ore': 'accept', 'electric-smelting': 'accept' },
    false,
  )
  const rejected = expect(result).rejects.toThrow('库内容已改变')
  await act(async () => {
    guard.discard()
    await rejected
  })
  expect(captureDocument()).toEqual(before)
})

it('keeps namespaced resource identity and category units from the recipe editor through files, local storage, library insertion and wired compilation', async () => {
  const fixture = compilerFixture()
  const seedRecipe = fixtureValue(fixture.recipes.r)
  useGlobalResourceTable.getState().addCategory({
    id: 'item_custom',
    displayName: 'Custom fluid',
    base_unit: 'mB',
    themeColor: 'blue',
    preferred_time_base: 'per_cycle',
  })
  useGlobalResourceTable.getState().ensureEntry('item:custom:ore')
  seedRecipe.outputs[0] = { portId: 'out', category: 'item_custom', id: 'ore', amount: 2 }
  delete fixtureValue(fixture.configuration).ports['["t","t"]']
  const source = fixture.nodes.find(node => node.type === 'sourceNode')
  if (!source) throw new Error('Missing source fixture')
  fixtureValue(source.data.ports)[0] = {
    portId: 's',
    category: 'item',
    id: 'custom:ore',
    amount: 10,
  }
  useRecipeStore.getState().loadAll(fixture.recipes)
  useCanvasStore.setState({
    nodes: fixture.nodes.filter(node => node.type !== 'targetNode'),
    edges: [],
    networkConfiguration: fixture.configuration,
  })
  const view = mount(<Harness editing />)
  const inputSection = `section[aria-label="${t('canvas.inputs')}"]`
  const resource = required<HTMLInputElement>(
    `${inputSection} input[aria-label="${t('editor.resourceId')}"]`,
  )
  click(resource)
  change(resource, 'item:custom:ore')
  key(resource, 'ArrowDown')
  key(resource, 'Enter')
  expect(
    required<HTMLInputElement>(`${inputSection} input[aria-label="${t('editor.resourceId')}"]`)
      .value,
  ).toBe('custom:ore')
  expect(
    required<HTMLInputElement>(`${inputSection} input[aria-label="${t('editor.category')}"]`).value,
  ).toBe('物品')
  expect(
    required(`${inputSection} button[aria-label="${t('editor.editUnit')}"]`).getAttribute('title'),
  ).toBe('个')
  expect(
    required(
      `section[aria-label="${t('canvas.outputs')}"] button[aria-label="${t('editor.editUnit')}"]`,
    ).getAttribute('title'),
  ).toBe('mB')
  await act(() => immediatePromise(() => click(button(t('editor.saveRecipe')))))
  const savedRecipe = fixtureValue(useRecipeStore.getState().recipes.r)
  expect(savedRecipe.base_inputs).toEqual([
    expect.objectContaining({
      category: 'item',
      id: 'custom:ore',
      unit: [{ baseUnitId: 'item', exponent: 1 }],
    }),
  ])
  expect(savedRecipe.base_outputs).toEqual([
    expect.objectContaining({
      category: 'item_custom',
      id: 'ore',
      unit: [{ baseUnitId: 'mB', exponent: 1 }],
    }),
  ])
  view.render(<Harness />)

  // Only the download transport is substituted; the production export builds the Blob.
  let downloaded: Blob | undefined
  vi.stubGlobal(
    'URL',
    class extends URL {
      /** Capture the browser download boundary without replacing serialization.
       * @param blob - Actual production export.
       * @returns Test-only object URL.
       */
      static createObjectURL(blob: Blob) {
        downloaded = blob
        return 'blob:document-export'
      }
      /** jsdom has no object URL resource to release. */
      static revokeObjectURL() {}
    },
  )
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  click(button('Export document'))
  expect(download).toHaveBeenCalledOnce()
  const exportedBlob = fixtureValue(downloaded)
  const exported = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    /** Resolve the exported document as text or reject an unexpected reader result. */
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Expected text from FileReader.readAsText'))
    }
    /** Reject the export read with the reader's error, falling back to a test diagnostic. */
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read the exported document'))
    }
    reader.readAsText(exportedBlob)
  })
  const exportedDocument: unknown = JSON.parse(exported)
  expect(
    fixtureValue(readCanvasDocument(exportedDocument).document.domain.recipes.r).inputs[0],
  ).toMatchObject({ category: 'item', id: 'custom:ore' })
  await act(() =>
    immediatePromise(() => {
      io.handleNewCanvas()
    }),
  )
  expect(useRecipeStore.getState().recipes).toEqual({})
  await importDocument(exportedDocument)
  const imported = captureDocument()
  expect(imported).toEqual(exportedDocument)
  await act(async () => {
    await io.handleSaveAs('Namespaced identities')
  })
  const saved = fixtureValue((await listLocalDocuments()).records[0])
  expect((await readLocalDocument(saved.id))?.document).toEqual(imported)
  await act(async () => {
    io.handleNewCanvas()
    await io.handleOpenLocalDocument(saved.id)
  })
  expect(captureDocument()).toEqual(imported)

  // The product imports recipe packages; it has no canvas-to-package export action.
  // Use the actual restored recipe as the package author's source, retaining its units.
  const recipe = fixtureValue(useRecipeStore.getState().dumpAll().r)
  const packageSource = {
    format: 'omniflow.recipe-library',
    schema_version: 1,
    source: { id: 'namespaced-roundtrip' },
    definitions: {
      categories: [
        {
          id: 'item_custom',
          displayName: 'Custom fluid',
          base_unit: 'mB',
          themeColor: 'blue',
          preferred_time_base: 'per_cycle',
        },
      ],
    },
    recipes: [
      {
        id: 'ore',
        name: 'Namespaced recipe',
        recipeType: { id: 'custom_generic' },
        duration_seconds: recipe.duration_seconds,
        inputs: recipe.inputs.map(port => ({
          resource: `${port.category}:${port.id}`,
          amount: port.amount,
          unit: port.unit,
        })),
        outputs: recipe.outputs.map(port => ({
          resource: `${port.category}:${port.id}`,
          amount: port.amount,
          unit: port.unit,
        })),
      },
    ],
  }
  const packageText = JSON.stringify(packageSource)
  // Remove the original recipe before asking the library to recreate it.
  await act(() =>
    immediatePromise(() => {
      useRecipeStore.setState({ recipes: {} })
      useCanvasStore
        .getState()
        .setNodes(useCanvasStore.getState().nodes.filter(node => node.type !== 'recipeNode'))
    }),
  )
  await act(() => immediatePromise(() => view.render(<Harness library />)))
  const packageLabel = fixtureValue(
    Array.from(document.querySelectorAll('label')).find(
      label => label.textContent === t('library.json'),
    ),
  )
  const textarea = packageLabel.querySelector('textarea')
  if (!textarea) throw new Error('Missing package JSON input')
  act(() => {
    const value = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
    if (!value?.set) throw new Error('Expected the native textarea value setter')
    value.set.call(textarea, packageText)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  click(button(t('library.previewImport')))
  await eventually(() => expect(button(t('library.save')).disabled).toBe(false))
  click(button(t('library.save')))
  await eventually(() =>
    expect(document.body.textContent).toContain(t('library.saved', { count: 1 })),
  )
  const library = await readRecipeLibrary()
  expect(library.issues).toEqual([])
  const entry = fixtureValue(currentLibraryEntries(library)[0])
  expect(entry.recipe.inputs[0]).toMatchObject({
    category: 'item',
    id: 'custom:ore',
    unit: [{ baseUnitId: 'item', exponent: 1 }],
  })
  expect(entry.recipe.outputs[0]).toMatchObject({
    category: 'item_custom',
    id: 'ore',
    unit: [{ baseUnitId: 'mB', exponent: 1 }],
  })
  const selectionLabel = fixtureValue(
    Array.from(document.querySelectorAll('label')).find(
      label => label.textContent === 'Namespaced recipe',
    ),
  )
  const selection = selectionLabel.querySelector('input')
  if (!selection) throw new Error('Missing library recipe selection')
  click(selection)
  click(button(t('library.previewNodes')))
  await eventually(() => expect(button(t('library.addNodes')).disabled).toBe(false))
  click(button(t('library.addNodes')))
  await eventually(() =>
    expect(document.body.textContent).toContain(t('library.inserted', { count: 1 })),
  )
  const inserted = fixtureValue(
    useCanvasStore.getState().nodes.find(node => node.type === 'recipeNode'),
  )
  const insertedRecipe = fixtureValue(useRecipeStore.getState().recipes[inserted.id])
  const connection = {
    source: 's',
    sourceHandle: 's',
    target: inserted.id,
    targetHandle: fixtureValue(fixtureValue(insertedRecipe.inputs[0]).portId),
  }
  expect(canvasOperations.isValidConnection(connection)).toBe(true)
  act(() => canvasOperations.onConnect(connection))
  expect(useCanvasStore.getState().edges).toEqual([expect.objectContaining(connection)])
  const canvas = useCanvasStore.getState()
  const model = compileNetwork({
    nodes: canvas.nodes,
    edges: canvas.edges,
    recipes: useRecipeStore.getState().recipes,
    environment: useSettingsStore.getState().units,
    configuration: canvas.networkConfiguration,
    requestId: 'real-resource-chain',
    documentRevision: canvas.documentRevision,
  })
  expect(model.ports.filter(port => port.resourceId === 'item:custom:ore')).toHaveLength(2)
  expect(
    model.ports.filter(port => port.resourceId === 'item:custom:ore').map(port => port.unit),
  ).toEqual([
    [
      { baseUnitId: 'item', exponent: 1 },
      { baseUnitId: 's', exponent: -1 },
    ],
    [
      { baseUnitId: 'item', exponent: 1 },
      { baseUnitId: 's', exponent: -1 },
    ],
  ])
  expect(model.ports.find(port => port.resourceId === 'item_custom:ore')).toMatchObject({
    unit: [
      { baseUnitId: 'mB', exponent: 1 },
      { baseUnitId: 's', exponent: -1 },
    ],
    coefficient: 2,
  })
  expect(new Set(model.nets.map(net => net.resourceId))).toEqual(
    new Set(['item:custom:ore', 'item_custom:ore']),
  )

  // Explicit old declarations remain diagnosable and unchanged instead of being
  // reinterpreted as the already-valid item/custom:ore resource.
  const damaged = structuredClone(imported)
  damaged.registry.categories.push({
    id: 'item:custom',
    displayName: 'Retained invalid source',
    base_unit: 'g',
    themeColor: 'red',
    preferred_time_base: 'per_cycle',
  })
  const badRecord = { ...saved, id: 'invalid-category-source', document: damaged }
  await db.localDocuments.add(badRecord)
  await expect(readLocalDocument(badRecord.id)).rejects.toThrow('item:custom')
  const issues = (await listLocalDocuments()).issues
  expect(issues).toHaveLength(1)
  expect(fixtureValue(issues[0]).id).toBe(badRecord.id)
  expect(fixtureValue(issues[0]).message).toContain('item:custom')
  expect(await db.localDocuments.get(badRecord.id)).toEqual(badRecord)
  const unchangedCanvas = captureDocument()
  const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {})
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
  await importDocument(damaged)
  expect(alert).toHaveBeenCalledWith(t('canvas.import_failed_check_the_json_file_format'))
  expect(diagnostic.mock.calls.flat().map(String).join(' ')).toContain('item:custom')
  expect(captureDocument()).toEqual(unchangedCanvas)
  const malformedPackage = structuredClone(packageSource)
  fixtureValue(malformedPackage.definitions.categories[0]).id = 'item:custom'
  const retainedText = JSON.stringify(malformedPackage)
  act(() => {
    const value = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
    if (!value?.set) throw new Error('Expected the native textarea value setter')
    value.set.call(textarea, retainedText)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  click(button(t('library.previewImport')))
  await eventually(() =>
    expect(document.body.textContent).toContain('/definitions/categories/0/id'),
  )
  expect(textarea.value).toBe(retainedText)
  expect(
    Array.from(document.querySelectorAll('button')).some(
      element => element.textContent === t('library.save'),
    ),
  ).toBe(false)
  expect(await readRecipeLibrary()).toEqual(library)
})
