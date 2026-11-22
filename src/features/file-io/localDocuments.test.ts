import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { db } from '@/common/db/omniflowDb'
import { fixtureValue } from '../../../fixtures/assertions'
import { documentKey } from '@/common/utils/saveBaseline'
import { encodeCanvasDocument } from './canvasDocument'
import { createBlankDocument } from './createBlankDocument'
import {
  createLocalDocument,
  hideLocalDocumentFromRecent,
  listLocalDocuments,
  markLocalDocumentOpened,
  readLocalDocument,
  updateLocalDocument,
} from './localDocuments'

/**
 * Encode a fresh blank canvas for tests of local document storage.
 * @returns A persistable canvas document.
 */
const document = () => encodeCanvasDocument(createBlankDocument())
beforeEach(async () => {
  await db.localDocuments.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
})

it('adds the named-document table while retaining recovery, scenarios and library storage', async () => {
  const previous = Object.fromEntries(
    db.tables
      .filter(table => table.name !== 'localDocuments')
      .map(table => [
        table.name,
        [table.schema.primKey.src, ...table.schema.indexes.map(index => index.src)].join(','),
      ]),
  )
  await db.delete()
  const old = new Dexie(db.name)
  old.version(4).stores(previous)
  await old.open()
  const recovery = {
    id: 'recovery',
    reason: 'automatic',
    revision: 1,
    createdAt: '2026-10-25T00:00:00.000Z',
    updatedAt: '2026-10-25T00:00:00.000Z',
    document: document(),
  }
  const scenario = {
    id: 'scenario',
    name: 'Keep',
    createdAt: recovery.createdAt,
    document: document(),
  }
  const imported = { id: 'import', entryIds: ['retained'] }
  await old.table('documentRecovery').add(recovery)
  await old.table('savedScenarios').add(scenario)
  await old.table('recipeLibraryImports').add(imported)
  old.close()
  await db.open()
  expect(await db.documentRecovery.get('recovery')).toEqual(recovery)
  expect(await db.savedScenarios.get('scenario')).toEqual(scenario)
  expect(await db.recipeLibraryImports.get('import')).toEqual(imported)
  expect((await createLocalDocument('New', document())).name).toBe('New')
})

it('creates independent named copies and captures detached input before the first await', async () => {
  const input = document(),
    original = structuredClone(input)
  const pending = createLocalDocument('  First copy  ', input)
  input.ui.nodeDisplayMode = 'compact'
  const first = await pending,
    second = await createLocalDocument('First copy', original)
  expect(first.name).toBe('First copy')
  expect(first.document).toEqual(original)
  expect(first.id).not.toBe(second.id)
  expect(first.openedAt).toBe(first.updatedAt)
  first.document.environment.ticksPerSecond = 40
  expect((await readLocalDocument(first.id))!.document).toEqual(original)
  expect((await readLocalDocument(second.id))!.document).toEqual(original)
})

it('rejects invalid user-provided names without creating records', async () => {
  await expect(createLocalDocument('   ', document())).rejects.toThrow()
  await expect(createLocalDocument('x'.repeat(201), document())).rejects.toThrow()
  expect(await db.localDocuments.count()).toBe(0)
})

it('writes detached snapshots and validates the stored baseline before replacing them', async () => {
  const initial = document(),
    next = document()
  const expected = structuredClone(initial)
  next.ui.nodeDisplayMode = 'compact'
  const saved = await createLocalDocument('Direct snapshot', initial)
  initial.ui.nodeDisplayMode = 'detailed'
  expect((await db.localDocuments.get(saved.id))?.document).toEqual(expected)
  await updateLocalDocument(saved.id, documentKey(saved.document), next)
  expect((await db.localDocuments.get(saved.id))?.document).toEqual(next)
})

it('rejects an encoder result that cannot be read back without overwriting a good copy', async () => {
  const saved = await createLocalDocument('Valid', document())
  const invalid = encodeCanvasDocument({
    ...createBlankDocument(),
    networkConfiguration: {
      version: 1,
      ports: {
        [JSON.stringify(['missing', 'port'])]: {
          scopeId: 'document',
          busId: 'default',
          semantics: { kind: 'capacity', available: Number.NaN },
        },
      },
      machines: {},
    },
  })
  await expect(createLocalDocument('Invalid', invalid)).rejects.toThrow()
  await expect(
    updateLocalDocument(saved.id, documentKey(saved.document), invalid),
  ).rejects.toThrow()
  expect(await db.localDocuments.count()).toBe(1)
  expect((await readLocalDocument(saved.id))?.document).toEqual(saved.document)
})

it.each(['unsupported format', 'invalid canvas'])(
  'rejects %s from storage without overwriting or hiding the damaged copy',
  async damage => {
    const saved = await createLocalDocument('External record', document())
    const damaged = {
      ...saved,
      document: damage === 'unsupported format' ? { ...saved.document, version: 2 } : {},
    }
    await db.localDocuments.put(damaged)
    await expect(readLocalDocument(saved.id)).rejects.toThrow()
    expect((await listLocalDocuments()).issues).toEqual([expect.objectContaining({ id: saved.id })])
    await expect(
      updateLocalDocument(saved.id, documentKey(saved.document), document()),
    ).rejects.toThrow()
    await expect(markLocalDocumentOpened(saved.id)).rejects.toThrow()
    await expect(hideLocalDocumentFromRecent(saved.id)).rejects.toThrow()
    expect(await db.localDocuments.get(saved.id)).toEqual(damaged)
  },
)

it('updates against the persisted baseline, preserving identity and detached contents', async () => {
  const original = await createLocalDocument('Original', document())
  const replacement = document()
  replacement.ui.nodeDisplayMode = 'compact'
  const pending = updateLocalDocument(original.id, documentKey(original.document), replacement)
  replacement.ui.nodeDisplayMode = 'detailed'
  const saved = await pending
  expect(saved).toMatchObject({
    id: original.id,
    name: original.name,
    createdAt: original.createdAt,
  })
  expect(saved.document.ui.nodeDisplayMode).toBe('compact')
  expect(saved.openedAt).toBe(saved.updatedAt)
  await expect(
    updateLocalDocument(original.id, documentKey(original.document), replacement),
  ).rejects.toThrow('changed')
  expect(await readLocalDocument(original.id)).toEqual(saved)
})

it('serializes competing saves so only one can replace the same old baseline', async () => {
  const original = await createLocalDocument('Shared', document()),
    key = documentKey(original.document)
  const a = document(),
    b = document()
  a.ui.nodeDisplayMode = 'compact'
  b.ui.nodeDisplayMode = 'detailed'
  const outcomes = await Promise.allSettled([
    updateLocalDocument(original.id, key, a),
    updateLocalDocument(original.id, key, b),
  ])
  expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(1)
  const winner = outcomes.find(result => result.status === 'fulfilled')!
  if (winner.status === 'fulfilled')
    expect(await readLocalDocument(original.id)).toEqual(winner.value)
})

it('retains a previous copy when a storage write fails and reports missing identities', async () => {
  const original = await createLocalDocument('Kept', document())
  const next = document()
  next.ui.nodeDisplayMode = 'compact'
  vi.spyOn(db.localDocuments, 'put').mockRejectedValueOnce(new Error('Quota exceeded'))
  await expect(
    updateLocalDocument(original.id, documentKey(original.document), next),
  ).rejects.toThrow('Quota exceeded')
  expect(await readLocalDocument(original.id)).toEqual(original)
  expect(await readLocalDocument('missing')).toBeUndefined()
  await expect(updateLocalDocument('missing', '', next)).rejects.toThrow('no longer exists')
  await expect(markLocalDocumentOpened('missing')).rejects.toThrow('no longer exists')
  await expect(hideLocalDocumentFromRecent('missing')).rejects.toThrow('no longer exists')
})

it('hides only the recent-open timestamp, and opening or saving makes the copy recent again', async () => {
  const original = await createLocalDocument('Keep on disk', document())
  const hidden = await hideLocalDocumentFromRecent(original.id)
  expect(hidden).toEqual({ ...original, openedAt: null })
  expect((await listLocalDocuments()).records).toEqual([hidden])
  const opened = await markLocalDocumentOpened(original.id)
  expect(opened.openedAt).not.toBeNull()
  expect(opened.updatedAt).toBe(original.updatedAt)
  expect(opened.document).toEqual(original.document)
  await hideLocalDocumentFromRecent(original.id)
  const saved = await updateLocalDocument(
    original.id,
    documentKey(original.document),
    original.document,
  )
  expect(saved.openedAt).not.toBeNull()
})

it('lists valid records in update order while individually reporting retained damaged records', async () => {
  const first = await createLocalDocument('First', document()),
    second = await createLocalDocument('Second', document())
  await db.localDocuments.put({ ...first, updatedAt: '2026-01-01T00:00:00.000Z' })
  await db.localDocuments.put({ ...second, updatedAt: '2026-02-01T00:00:00.000Z' })
  const damaged = { ...first, id: 'broken', name: '', document: {} }
  await db.localDocuments.add(damaged)
  const listed = await listLocalDocuments()
  expect(listed.records.map(record => record.id)).toEqual([second.id, first.id])
  expect(listed.issues).toHaveLength(1)
  expect(fixtureValue(listed.issues[0]).id).toBe('broken')
  expect(fixtureValue(listed.issues[0]).message).toContain('name')
  expect(await db.localDocuments.get('broken')).toEqual(damaged)
  await expect(readLocalDocument('broken')).rejects.toThrow()
})

it.each(['item:custom', 'item_custom'])(
  'keeps original old DB data after validating unused category %s',
  async category => {
    const saved = await createLocalDocument('Identity', document())
    saved.document.registry.categories.push({
      id: category,
      displayName: 'Retained',
      base_unit: 'g',
      themeColor: 'red',
      preferred_time_base: 'per_cycle',
    })
    await db.localDocuments.put(saved)
    if (category.includes(':')) {
      await expect(readLocalDocument(saved.id)).rejects.toThrow(/category/)
      const { issues } = await listLocalDocuments()
      expect(issues).toHaveLength(1)
      expect(fixtureValue(issues[0]).id).toBe(saved.id)
      expect(fixtureValue(issues[0]).message).toContain(category)
    } else expect((await listLocalDocuments()).records).toHaveLength(1)
    expect(await db.localDocuments.get(saved.id)).toEqual(saved)
  },
)
