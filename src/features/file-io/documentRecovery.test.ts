import { fixtureValue } from '../../../fixtures/assertions'
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { db, type StoredDocumentRecoveryRecord } from '@/common/db/omniflowDb'
import { captureDocument } from './captureDocument'
import { encodeCanvasDocument } from './canvasDocument'
import { createBlankDocument } from './createBlankDocument'
import {
  getDocumentRecovery,
  listDocumentRecovery,
  readDocumentRecovery,
  saveDocumentRecovery,
  type DocumentRecoveryRecord,
} from './documentRecovery'

/**
 * Create an automatic recovery record with a deterministic revision timestamp.
 * @param id - Recovery record ID.
 * @param revision - Revision number, also used as the timestamp's seconds offset.
 * @returns An encoded blank document with recovery metadata.
 */
const record = (id = 'session', revision = 1): DocumentRecoveryRecord => ({
  id,
  revision,
  reason: 'automatic',
  createdAt: '2026-10-25T00:00:00.000Z',
  updatedAt: new Date(Date.UTC(2026, 9, 25, 0, 0, revision)).toISOString(),
  document: encodeCanvasDocument(createBlankDocument()),
})

beforeEach(async () => {
  await db.documentRecovery.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('adds recovery storage to the existing database without losing scenarios or recipe-library records', async () => {
  const previous = Object.fromEntries(
    db.tables
      .filter(table => table.name !== 'documentRecovery')
      .map(table => [
        table.name,
        [table.schema.primKey.src, ...table.schema.indexes.map(index => index.src)].join(','),
      ]),
  )
  await db.delete()
  const old = new Dexie(db.name)
  old.version(3).stores(previous)
  await old.open()
  const library = { id: 'retained-import', importedAt: '2026-10-01T00:00:00.000Z' }
  const scenario = {
    id: 'retained-scenario',
    name: 'Original',
    createdAt: '2026-10-01T00:00:00.000Z',
    document: record().document,
  }
  await old.table('recipeLibraryImports').add(library)
  await old.table('savedScenarios').add(scenario)
  old.close()
  await db.open()
  expect(await db.recipeLibraryImports.get(library.id)).toEqual(library)
  expect(await db.savedScenarios.get(scenario.id)).toEqual(scenario)
  expect(await saveDocumentRecovery(record())).toBe('saved')
  expect(await getDocumentRecovery('session')).toEqual(record())
})

it('captures detached current-format inputs before awaiting storage and leaves manual saves/live state untouched', async () => {
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { setItem })
  const current = captureDocument(),
    original = record(),
    expected = structuredClone(original)
  const saving = saveDocumentRecovery(original)
  original.document.ui.nodeDisplayMode = 'compact'
  original.updatedAt = '2026-10-26T00:00:00.000Z'
  await saving
  expect(await getDocumentRecovery(original.id)).toEqual(expected)
  const read = fixtureValue(await getDocumentRecovery(original.id))
  read.document.environment.ticksPerSecond = 40
  expect(await getDocumentRecovery(original.id)).toEqual(expected)
  expect(captureDocument()).toEqual(current)
  expect(setItem).not.toHaveBeenCalled()
})

it('keeps one automatic record per session and skips identical revision retries without another write', async () => {
  const first = record()
  expect(await saveDocumentRecovery(first)).toBe('saved')
  const put = vi.spyOn(db.documentRecovery, 'put'),
    add = vi.spyOn(db.documentRecovery, 'add')
  expect(await saveDocumentRecovery({ ...first, updatedAt: '2026-10-26T00:00:00.000Z' })).toBe(
    'unchanged',
  )
  expect(put).not.toHaveBeenCalled()
  expect(add).not.toHaveBeenCalled()
  const later = record('session', 2)
  later.document.ui.nodeDisplayMode = 'compact'
  expect(await saveDocumentRecovery(later)).toBe('saved')
  expect(await db.documentRecovery.count()).toBe(1)
  expect(await getDocumentRecovery('session')).toEqual(later)
  expect(await saveDocumentRecovery(record('another-session'))).toBe('saved')
  expect(await db.documentRecovery.count()).toBe(2)
})

it('serializes concurrent revision checks and never lets an older write replace newer contents', async () => {
  const old = record('session', 1),
    newest = record('session', 2)
  newest.document.ui.nodeDisplayMode = 'compact'
  expect(await Promise.all([saveDocumentRecovery(newest), saveDocumentRecovery(old)])).toEqual([
    'saved',
    'stale',
  ])
  expect(await getDocumentRecovery('session')).toEqual(newest)
  const oldSecond = record('second', 1),
    newSecond = record('second', 2)
  newSecond.document.ui.nodeDisplayMode = 'detailed'
  await Promise.all([saveDocumentRecovery(oldSecond), saveDocumentRecovery(newSecond)])
  expect(await getDocumentRecovery('second')).toEqual(newSecond)
})

it('advances equal-content high-water revisions so a delayed intermediate change cannot win', async () => {
  const first = record('session', 1),
    delayed = record('session', 2),
    latest = record('session', 3)
  delayed.document.ui.nodeDisplayMode = 'compact'
  await saveDocumentRecovery(first)
  expect(await saveDocumentRecovery(latest)).toBe('saved')
  expect(await saveDocumentRecovery(delayed)).toBe('stale')
  expect((await getDocumentRecovery('session'))?.revision).toBe(3)
  expect((await getDocumentRecovery('session'))?.document).toEqual(first.document)
})

it('rejects conflicting revisions, changed session identity and overwriting preserved originals', async () => {
  const original = record()
  await saveDocumentRecovery(original)
  const conflict = structuredClone(original)
  conflict.document.ui.nodeDisplayMode = 'compact'
  await expect(saveDocumentRecovery(conflict)).rejects.toThrow('different content')
  await expect(
    saveDocumentRecovery({ ...original, revision: 2, createdAt: '2026-10-26T00:00:00.000Z' }),
  ).rejects.toThrow('another session')
  await expect(
    saveDocumentRecovery({ ...original, reason: 'before_restore', revision: 0 }),
  ).rejects.toThrow('preserved original')
  const preserved = { ...record('before-restore', 0), reason: 'before_restore' as const }
  expect(await saveDocumentRecovery(preserved)).toBe('saved')
  expect(await saveDocumentRecovery(preserved)).toBe('unchanged')
  const replacement = structuredClone(preserved)
  replacement.document.ui.nodeDisplayMode = 'detailed'
  await expect(saveDocumentRecovery(replacement)).rejects.toThrow('cannot be overwritten')
  await expect(saveDocumentRecovery({ ...preserved, reason: 'automatic' })).rejects.toThrow(
    'preserved original',
  )
  expect(await getDocumentRecovery(preserved.id)).toEqual(preserved)
  expect(await getDocumentRecovery(original.id)).toEqual(original)
})

it('retains malformed records including rows missing indexed dates while listing valid sessions newest first', async () => {
  const first = record('first', 1),
    second = record('second', 2)
  await saveDocumentRecovery(first)
  await saveDocumentRecovery(second)
  const badDocument = { ...record('bad-document'), document: { version: 8 } }
  const badMetadata = {
    id: 'bad-metadata',
    document: first.document,
  } as StoredDocumentRecoveryRecord
  await db.documentRecovery.add(badDocument)
  await db.documentRecovery.add(badMetadata)
  const listed = await listDocumentRecovery()
  expect(listed.records.map(item => item.id)).toEqual(['second', 'first'])
  expect(listed.issues.map(issue => issue.id).sort()).toEqual(['bad-document', 'bad-metadata'])
  expect(await db.documentRecovery.count()).toBe(4)
  expect(await db.documentRecovery.get('bad-document')).toEqual(badDocument)
  expect(await db.documentRecovery.get('bad-metadata')).toEqual(badMetadata)
  expect(await getDocumentRecovery('missing')).toBeUndefined()
  await expect(getDocumentRecovery('bad-document')).rejects.toThrow()
  await expect(saveDocumentRecovery(record('bad-document', 2))).rejects.toThrow()
  expect(await db.documentRecovery.get('bad-document')).toEqual(badDocument)
})

it('propagates transaction/storage failures while retaining the previous valid recovery record', async () => {
  const previous = record()
  await saveDocumentRecovery(previous)
  const put = vi
    .spyOn(db.documentRecovery, 'put')
    .mockRejectedValueOnce(new Error('quota exceeded'))
  const updated = record('session', 2)
  updated.document.ui.nodeDisplayMode = 'compact'
  await expect(saveDocumentRecovery(updated)).rejects.toThrow('quota exceeded')
  expect(await getDocumentRecovery('session')).toEqual(previous)
  put.mockRestore()
  const actualPut = db.documentRecovery.put.bind(db.documentRecovery)
  const abort = vi.spyOn(db.documentRecovery, 'put').mockImplementationOnce((value, key) =>
    actualPut(value, key).then(() => {
      throw new Error('abort after write')
    }),
  )
  await expect(saveDocumentRecovery(updated)).rejects.toThrow('abort after write')
  expect(await getDocumentRecovery('session')).toEqual(previous)
  abort.mockRestore()
  const add = vi
    .spyOn(db.documentRecovery, 'add')
    .mockRejectedValueOnce(new Error('storage blocked'))
  await expect(saveDocumentRecovery(record('another'))).rejects.toThrow('storage blocked')
  expect(await getDocumentRecovery('another')).toBeUndefined()
  add.mockRestore()
  expect(await saveDocumentRecovery(updated)).toBe('saved')
})

it('validates metadata and accepts only the current compact format without migration', () => {
  const current = record()
  expect(readDocumentRecovery(current)).toEqual(current)
  for (const version of [2, 7, 8, '1.0.1'])
    expect(() =>
      readDocumentRecovery({ ...current, document: { ...current.document, version } }),
    ).toThrow()
  for (const revision of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1])
    expect(() => readDocumentRecovery({ ...current, revision })).toThrow()
  expect(() => readDocumentRecovery({ ...current, reason: 'before_restore', revision: 1 })).toThrow(
    'revision zero',
  )
  expect(() => readDocumentRecovery({ ...current, createdAt: 'invalid' })).toThrow()
  expect(() => readDocumentRecovery({ ...current, id: ' ' })).toThrow()
  expect(() => readDocumentRecovery({ ...current, id: ' session ' })).toThrow()
  expect(() => readDocumentRecovery({ ...current, extra: true })).toThrow()
})
