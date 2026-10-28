// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { act, useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, eventually, change, click, required } from '../../../tests/helpers/reactDom'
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
import { commitRecipeImport, currentLibraryEntries, previewRecipeImport, readRecipeLibrary } from '@/features/recipe-library/library'
import exampleJson from '../../../fixtures/recipes/basic-library.json?raw'

const initial = { canvas: useCanvasStore.getState(), recipes: useRecipeStore.getState(), settings: useSettingsStore.getState(), registry: useGlobalResourceTable.getState() }
let guard: ReturnType<typeof useEditorGuard>, io: ReturnType<typeof useFileIO>, commit: (action: () => void) => void
let identity = {}, failCommit = false
const applied = vi.fn(), closed = vi.fn()
function Harness({ recovery = false }: { recovery?: boolean }) {
  const canvas = useCanvasStore()
  const currentGuard = useEditorGuard()
  const nodesRef = useRef(canvas.nodes), edgesRef = useRef(canvas.edges), fileInputRef = useRef<HTMLInputElement>(null)
  const history = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  const currentCommit = (action: () => void) => history.commitEdit(() => { action(); if (failCommit) throw new Error('write failed after mutation') })
  const currentIO = useFileIO({ storageKey: 'integration-22', nodesRef, edgesRef, fileInputRef, setNodes: canvas.setNodes, setEdges: canvas.setEdges,
    commitEdit: currentCommit, confirmReplace: () => true, onLoaded: () => { identity = {}; currentGuard.reset() }, onSaved: () => {}, normalizeCanvasNode: node => node,
    resetSystemStats: canvas.resetCalculationState, getDocumentIdentity: () => identity, requestDocumentEdit: currentGuard.request,
    runDocumentOperation: operation => runAuthorizedDocumentOperation(currentGuard.request, { ...operation,
      signal: operation.signal ? AbortSignal.any([operation.signal, currentGuard.getSignal()]) : currentGuard.getSignal(),
    }),
  })
  useLayoutEffect(() => { guard = currentGuard; commit = currentCommit; io = currentIO })
  return <><input type="file" aria-label="Import document" ref={fileInputRef} onChange={currentIO.handleImportJson} />{recovery ? <RecoverySnapshotsDialog request={currentGuard.request} operationSignal={currentGuard.getSignal()} getDocumentIdentity={() => identity} onApply={applied} onClose={closed} /> : null}</>
}
function draft(save: () => boolean | Promise<boolean> = () => false) {
  const editor = { dirty: true, discard: () => { editor.dirty = false }, save }
  act(() => guard.register(editor))
  return editor
}
beforeEach(async () => {
  await Promise.all([db.localDocuments.clear(), db.documentRecovery.clear(), db.recipeLibraryEntries.clear(), db.recipeLibraryHeads.clear(), db.recipeLibraryImports.clear()])
  useCanvasStore.getState().resetCanvas(); useRecipeStore.setState({ recipes: {} }); identity = {}; failCommit = false
  applied.mockReset(); closed.mockReset()
})
afterEach(() => {
  act(() => { useCanvasStore.setState(initial.canvas, true); useRecipeStore.setState(initial.recipes, true); useSettingsStore.setState(initial.settings, true); useGlobalResourceTable.setState(initial.registry, true) })
})
async function pendingOpen() {
  const view = mount(<Harness />)
  const record = await createLocalDocument('stored source', captureDocument())
  draft()
  let outcome: unknown = 'pending'
  const result = io.handleOpenLocalDocument(record.id).then(value => { outcome = value }, error => { outcome = error })
  await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
  return { view, record, result, outcome: () => outcome }
}
/** Dispatch a file selection and await the real reader without replacing its behavior. */
async function importDocument(document: ReturnType<typeof captureDocument>) {
  const read = FileReader.prototype.readAsText
  let finished!: () => void
  const loaded = new Promise<void>(resolve => { finished = resolve })
  const observe = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader, file) {
    this.addEventListener('loadend', finished, { once: true })
    read.call(this, file)
  })
  try {
    const input = required<HTMLInputElement>('input[type="file"]')
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([JSON.stringify(document)], 'incoming.json')] })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await loaded })
  } finally { observe.mockRestore() }
}
it.each(['reset', 'unmount', 'cancel', 'save-failed'] as const)('settles real local open after %s without replacing inputs', async mode => {
  const operation = await pendingOpen(), before = captureDocument()
  await act(async () => {
    if (mode === 'reset') guard.reset()
    else if (mode === 'unmount') operation.view.unmount()
    else if (mode === 'cancel') guard.cancel()
    else await guard.save()
    await operation.result
  })
  expect(operation.outcome()).toBe(false); expect(captureDocument()).toEqual(before)
})
it.each(['update', 'delete', 'identity'] as const)('revalidates local source and document after deferred authorization: %s', async changeKind => {
  const operation = await pendingOpen(), before = captureDocument()
  if (changeKind === 'update') { const next = structuredClone(operation.record.document); next.environment.ticksPerSecond = 37; await updateLocalDocument(operation.record.id, documentKey(operation.record.document), next) }
  if (changeKind === 'delete') await db.localDocuments.delete(operation.record.id)
  if (changeKind === 'identity') identity = {}
  await act(async () => { guard.discard(); await operation.result })
  if (changeKind === 'update') { expect(operation.outcome()).toBe(true); expect(captureDocument().environment.ticksPerSecond).toBe(37) }
  else { expect(operation.outcome()).toBeInstanceOf(Error); expect(captureDocument()).toEqual(before) }
})
it('rejects a competing local open without replacing the first guard owner', async () => {
  const operation = await pendingOpen()
  expect(await io.handleOpenLocalDocument(operation.record.id)).toBe(false)
  expect(guard.getSnapshot().asking).toBe(true)
  await act(async () => { guard.cancel(); await operation.result })
  expect(operation.outcome()).toBe(false)
})
it.each(['local', 'file'] as const)('allows the admitted local open to finish after a competing %s open is rejected', async competitor => {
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
  await act(async () => { guard.discard(); await operation.result })
  expect(operation.outcome()).toBe(true)
  expect(captureDocument()).toEqual(operation.record.document)
})
it('keeps an admitted file import valid when a competing local open is rejected', async () => {
  mount(<Harness />)
  const incoming = captureDocument(), other = structuredClone(incoming)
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
  const first = captureDocument(), second = structuredClone(first)
  first.environment.ticksPerSecond = 37
  second.environment.ticksPerSecond = 41
  const records = await Promise.all([createLocalDocument('first', first), createLocalDocument('second', second)])
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { entered = resolve })
  const lock = db.transaction('rw', db.localDocuments, async () => { entered(); await Dexie.waitFor(gate) })
  await started
  const read = vi.fn((record: unknown) => record)
  db.localDocuments.hook('reading', read)
  await Dexie.ignoreTransaction(async () => {
    try {
      const reads = records.map(record => io.handleOpenLocalDocument(record.id))
      expect(read).not.toHaveBeenCalled()
      await act(async () => {
        release(); await lock
        const outcomes = await Promise.all(reads)
        expect(outcomes.filter(Boolean)).toHaveLength(1)
        expect(captureDocument()).toEqual(outcomes[0] ? first : second)
        await db.localDocuments.count()
        for (const record of records) expect(read).toHaveBeenCalledWith(expect.objectContaining({ id: record.id }))
      })
    } finally {
      db.localDocuments.hook('reading').unsubscribe(read)
      release(); await lock
    }
  })
})
it('rolls back a real local replacement transaction and permits retry', async () => {
  mount(<Harness />)
  const before = captureDocument(), next = structuredClone(before); next.environment.ticksPerSecond = 43
  const record = await createLocalDocument('transaction', next)
  failCommit = true
  await act(async () => { await expect(io.handleOpenLocalDocument(record.id)).rejects.toThrow('write failed') })
  expect(captureDocument()).toEqual(before)
  failCommit = false
  await act(async () => { expect(await io.handleOpenLocalDocument(record.id)).toBe(true) })
  expect(captureDocument()).toEqual(next)
})
it('settles reset during a real database read and ignores its late completion', async () => {
  mount(<Harness />)
  const record = await createLocalDocument('blocked read', captureDocument())
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { entered = resolve })
  const lock = db.transaction('rw', db.localDocuments, async () => { entered(); await Dexie.waitFor(gate) })
  await started
  await Dexie.ignoreTransaction(async () => {
    try {
      const result = io.handleOpenLocalDocument(record.id)
      act(() => guard.reset())
      expect(await result).toBe(false)
      release(); await lock
      await act(async () => { await db.localDocuments.count() })
      expect(guard.getSnapshot().asking).toBe(false)
    } finally { release(); await lock }
  })
})
async function libraryPlan() {
  const imported = parseRecipePackage(exampleJson).package
  if (!imported) throw new Error('missing fixture package')
  await commitRecipeImport(previewRecipeImport(imported, [], await readRecipeLibrary()), { 'crush-ore': 'accept', 'electric-smelting': 'accept' }, false)
  return previewRecipeInstantiation(currentLibraryEntries(await readRecipeLibrary()), { x: 0, y: 0 })
}
it.each(['delete', 'identity', 'reset', 'unmount', 'save-failed'] as const)('settles a reviewed library insertion after %s', async mode => {
  const view = mount(<Harness />), plan = await libraryPlan(), before = captureDocument()
  draft()
  const rejected = expect(instantiateLibrarySelection(plan, { guard, getDocumentIdentity: () => identity, commit })).rejects.toThrow()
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
})
it('rolls back insertion after a write failure and commits a valid retry once', async () => {
  mount(<Harness />); const plan = await libraryPlan(), before = captureDocument()
  failCommit = true
  await act(async () => { await expect(instantiateLibrarySelection(plan, { guard, getDocumentIdentity: () => identity, commit })).rejects.toThrow('write failed') })
  expect(captureDocument()).toEqual(before); failCommit = false
  await act(async () => { await instantiateLibrarySelection(plan, { guard, getDocumentIdentity: () => identity, commit }) })
  expect(useCanvasStore.getState().nodes).toHaveLength(plan.nodes.length)
})
async function recoveryReady() {
  const now = '2026-10-27T00:00:00.000Z'
  await saveDocumentRecovery({ id: 'reviewed', createdAt: now, updatedAt: now, reason: 'automatic', revision: 1, document: captureDocument() })
  const view = mount(<Harness recovery />)
  await eventually(() => expect(document.querySelector('option[value=reviewed]')).not.toBeNull())
  change(required<HTMLSelectElement>('select'), 'reviewed')
  return view
}
function restoreButton() { const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('footer button')); const last = buttons.at(-1); if (!last) throw new Error('no restore button'); return last }
it.each(['reset', 'unmount'] as const)('does not back up or apply a recovery read that outlives %s', async mode => {
  const view = await recoveryReady(), before = captureDocument()
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { entered = resolve })
  const lock = db.transaction('rw', db.documentRecovery, async () => { entered(); await Dexie.waitFor(gate) })
  await started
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
        release(); await lock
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
      release(); await lock
    }
  })
})
it.each(['delete', 'update', 'identity'] as const)('preserves recovery inputs after reviewed source/document %s', async mode => {
  await recoveryReady(); const before = captureDocument(); draft(); click(restoreButton())
  if (mode === 'delete') await db.documentRecovery.delete('reviewed')
  if (mode === 'update') await db.documentRecovery.update('reviewed', { revision: 2 })
  if (mode === 'identity') identity = {}
  act(() => guard.discard())
  await eventually(() => expect(required('[role=alert]')).toBeTruthy())
  expect(applied).not.toHaveBeenCalled(); expect(captureDocument()).toEqual(before)
})
it('does not replace recovery inputs when the real database rejects the backup', async () => {
  await recoveryReady(); const before = captureDocument()
  const failBackup = (_key: unknown, record: { reason: string }) => { if (record.reason === 'before_restore') throw new Error('backup storage failure') }
  db.documentRecovery.hook('creating', failBackup)
  try {
    click(restoreButton())
    await eventually(() => expect(required('[role=alert]').textContent).toContain('backup storage failure'))
    expect(applied).not.toHaveBeenCalled(); expect(captureDocument()).toEqual(before)
    expect(await db.documentRecovery.count()).toBe(1)
  } finally { db.documentRecovery.hook('creating').unsubscribe(failBackup) }
  click(restoreButton()); await eventually(() => expect(applied).toHaveBeenCalledOnce())
  expect(await db.documentRecovery.count()).toBe(2)
})

it.each(['busy', 'unmount', 'cancel', 'save-failed'] as const)('settles recovery authorization after a real backup: %s', async mode => {
  const view = await recoveryReady(), before = captureDocument(), other = vi.fn()
  const startDraft = (_key: unknown, record: { reason: string }) => {
    if (record.reason !== 'before_restore') return
    draft()
    if (mode === 'busy') act(() => { guard.request(other) })
  }
  db.documentRecovery.hook('creating', startDraft)
  try {
    click(restoreButton())
    await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
    // The backup commit precedes the second authorization. Wait for storage, not a timer.
    await eventually(() => expect(document.querySelector('select')?.disabled).toBe(mode !== 'busy'))
    if (mode === 'busy') {
      expect(other).not.toHaveBeenCalled()
      act(() => guard.cancel())
    } else if (mode === 'unmount') view.unmount()
    else if (mode === 'cancel') act(() => guard.cancel())
    else await act(async () => { await guard.save() })
    await eventually(() => expect(guard.getSnapshot().asking).toBe(false))
    expect(applied).not.toHaveBeenCalled(); expect(captureDocument()).toEqual(before)
    if (mode === 'cancel' || mode === 'save-failed') await eventually(() => expect(closed).toHaveBeenCalledOnce())
  } finally { db.documentRecovery.hook('creating').unsubscribe(startDraft) }
})
it('rereads a reviewed library source after a new draft appears during the real database read', async () => {
  mount(<Harness />); const plan = await libraryPlan(), before = captureDocument()
  const result = instantiateLibrarySelection(plan, { guard, getDocumentIdentity: () => identity, commit })
  draft()
  await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
  const changed = exampleJson.replace('"duration_seconds": 2', '"duration_seconds": 10')
  expect(changed).not.toBe(exampleJson)
  const imported = parseRecipePackage(changed).package
  if (!imported) throw new Error('missing fixture package')
  await commitRecipeImport(previewRecipeImport(imported, [], await readRecipeLibrary()), { 'crush-ore': 'accept', 'electric-smelting': 'accept' }, false)
  const rejected = expect(result).rejects.toThrow('库内容已改变')
  await act(async () => { guard.discard(); await rejected })
  expect(captureDocument()).toEqual(before)
})
