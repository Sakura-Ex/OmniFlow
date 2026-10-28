import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/common/db/omniflowDb'
import examplePackage from '../../../fixtures/recipes/basic-library.json?raw'
import { parseRecipePackage } from './recipePackage'
import { commitRecipeImport, currentLibraryEntries, libraryEntryHistory, previewLibraryHistoryRestore, previewRecipeImport, readRecipeLibrary } from './library'
import { captureDocument } from '@/features/file-io/captureDocument'

beforeEach(async () => {
  await db.transaction('rw', db.recipeLibraryEntries, db.recipeLibraryHeads, db.recipeLibraryImports, async () => {
    await db.recipeLibraryEntries.clear(); await db.recipeLibraryHeads.clear(); await db.recipeLibraryImports.clear()
  })
})

const parse = (text = examplePackage) => {
  const result = parseRecipePackage(text)
  expect(result.issues).toEqual([])
  return result.package!
}
const accept = { 'crush-ore': 'accept', 'electric-smelting': 'accept' } as const

describe('local library import transactions', () => {
  it('rejects uncapturable input before writing any records', async () => {
    const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
    Object.assign(preview, { uncapturable: () => undefined })
    await expect(commitRecipeImport(preview, accept, false)).rejects.toThrow()
    expect(await readRecipeLibrary()).toMatchObject({ entries: [], heads: [], issues: [] })
    expect(await db.recipeLibraryImports.count()).toBe(0)
  })

  it.each(['keep', 'accept'] as const)('captures retained entry references for %s', async decision => {
    await commitRecipeImport(previewRecipeImport(parse(), [], await readRecipeLibrary()), accept, false)
    const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const original = structuredClone(preview)
    const decisions = { 'crush-ore': decision, 'electric-smelting': decision }
    const pending = commitRecipeImport(preview, decisions, false)
    for (const row of preview.rows) {
      row.existing!.id = 'changed-existing'
      row.reusable!.id = 'changed-reusable'
    }
    const ids = await pending
    expect(ids).toEqual(original.rows.map(row => row.existing!.id))
    expect(await db.recipeLibraryEntries.count()).toBe(2)
    expect(await commitRecipeImport(original, decisions, false)).toEqual(ids)
  })

  it.each(['content', 'decision', 'identity', 'baseline', 'rows'] as const)('captures the approved import before caller mutation: %s', async mutation => {
    const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const decisions: Record<string, 'accept' | 'keep' | 'exclude'> = { ...accept }
    const original = structuredClone(preview)
    const pending = commitRecipeImport(preview, decisions, false)
    if (mutation === 'content') preview.rows[0]!.candidate.recipe.duration_seconds = 99
    if (mutation === 'decision') decisions['crush-ore'] = 'keep'
    if (mutation === 'identity') preview.id = 'changed-preview'
    if (mutation === 'baseline') preview.baseline = 'changed-baseline'
    if (mutation === 'rows') preview.rows[0]!.candidate.id = 'changed-entry'
    const ids = await pending
    expect(ids).toEqual(original.rows.map(row => row.candidate.id))
    expect(await db.recipeLibraryEntries.bulkGet(ids)).toEqual(original.rows.map(row => row.candidate))
    expect(await db.recipeLibraryHeads.toArray()).toEqual(expect.arrayContaining(original.rows.map(row => ({
      key: JSON.stringify([row.candidate.sourceId, row.recipeId]), entryId: row.candidate.id,
    }))))
    expect(await commitRecipeImport(original, accept, false)).toEqual(ids)
    expect(await db.recipeLibraryImports.count()).toBe(1)
    const changed = structuredClone(original)
    changed.rows[0]!.candidate.name = 'Changed after acknowledgement'
    await expect(commitRecipeImport(changed, accept, false)).rejects.toThrow('重新预览')
  })

  it('reviews and restores retained content without copying records or changing the canvas', async () => {
    const canvas = captureDocument()
    const first = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const ids = await commitRecipeImport(first, accept, false)
    const changed = JSON.parse(examplePackage)
    changed.recipes[0].duration_seconds = 7
    await commitRecipeImport(previewRecipeImport(parse(JSON.stringify(changed)), [], await readRecipeLibrary()), accept, false)
    const snapshot = await readRecipeLibrary()
    const active = currentLibraryEntries(snapshot).find(entry => entry.recipeId === 'crush-ore')!
    expect(libraryEntryHistory(active, snapshot).map(entry => entry.id)).toEqual([ids[0]])
    const preview = previewLibraryHistoryRestore(ids[0], snapshot)
    expect(preview.rows[0].existing?.recipe.duration_seconds).toBe(7)
    expect(preview.rows[0].candidate.recipe.duration_seconds).toBe(2)
    expect(await readRecipeLibrary()).toEqual(snapshot)
    await commitRecipeImport(preview, { 'crush-ore': 'accept' }, false)
    await commitRecipeImport(preview, { 'crush-ore': 'accept' }, false)
    const restored = await readRecipeLibrary()
    expect(currentLibraryEntries(restored).find(entry => entry.recipeId === 'crush-ore')?.id).toBe(ids[0])
    expect(restored.entries).toHaveLength(3)
    expect(libraryEntryHistory(restored.entries.find(entry => entry.id === ids[0])!, restored).map(entry => entry.id)).toEqual([active.id])
    expect(captureDocument()).toEqual(canvas)
    expect(() => previewLibraryHistoryRestore(ids[0], restored)).toThrow('已是当前内容')
    expect(() => previewLibraryHistoryRestore('missing', restored)).toThrow('已不存在')
  })

  it('rejects a historical restore preview after another import switches active content', async () => {
    const ids = await commitRecipeImport(previewRecipeImport(parse(), [], await readRecipeLibrary()), accept, false)
    const changed = JSON.parse(examplePackage)
    changed.recipes[0].duration_seconds = 7
    await commitRecipeImport(previewRecipeImport(parse(JSON.stringify(changed)), [], await readRecipeLibrary()), accept, false)
    const preview = previewLibraryHistoryRestore(ids[0], await readRecipeLibrary())
    changed.recipes[0].duration_seconds = 9
    await commitRecipeImport(previewRecipeImport(parse(JSON.stringify(changed)), [], await readRecipeLibrary()), accept, false)
    const before = await readRecipeLibrary()
    await expect(commitRecipeImport(preview, { 'crush-ore': 'accept' }, false)).rejects.toThrow('配方库已改变')
    expect(await readRecipeLibrary()).toEqual(before)
  })

  it('acknowledges retries without duplicate records and reuses identical later imports', async () => {
    const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const ids = await commitRecipeImport(preview, accept, false)
    expect(await commitRecipeImport(preview, accept, false)).toEqual(ids)
    const next = previewRecipeImport(parse(), [], await readRecipeLibrary())
    expect(next.rows.map(row => row.status)).toEqual(['reuse', 'reuse'])
    expect(await commitRecipeImport(next, accept, false)).toEqual(ids)
    expect(await db.recipeLibraryEntries.count()).toBe(2)
    expect(currentLibraryEntries(await readRecipeLibrary())).toHaveLength(2)
  })

  it('compares only a recipe dependency closure when a later package adds another recipe', async () => {
    const input = JSON.parse(examplePackage)
    input.recipes = [input.recipes[0]]
    const first = previewRecipeImport(parse(JSON.stringify(input)), [], await readRecipeLibrary())
    await commitRecipeImport(first, accept, false)
    const next = previewRecipeImport(parse(), [], await readRecipeLibrary())
    expect(next.rows[0].status).toBe('reuse')
    expect(next.rows[1].status).toBe('new')
  })

  it('requires a conflict decision and keeps the earlier immutable content after replacement', async () => {
    const first = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const oldIds = await commitRecipeImport(first, accept, false)
    const changed = JSON.parse(examplePackage)
    changed.recipes[0].duration_seconds = 7
    const next = previewRecipeImport(parse(JSON.stringify(changed)), [], await readRecipeLibrary())
    expect(next.rows[0].status).toBe('conflict')
    await expect(commitRecipeImport(next, {}, false)).rejects.toThrow('请决定')
    const ids = await commitRecipeImport(next, accept, false)
    expect(ids[0]).not.toBe(oldIds[0])
    expect((await db.recipeLibraryEntries.get(oldIds[0]))?.recipe.duration_seconds).toBe(2)
    expect(await db.recipeLibraryEntries.count()).toBe(3)
    await expect(commitRecipeImport(next, { ...accept, 'crush-ore': 'keep' }, false)).rejects.toThrow('已经保存')
  })

  it('rejects a stale preview and requires explicit exclusion of invalid entries', async () => {
    const incoming = parse()
    const snapshot = await readRecipeLibrary()
    const stale = previewRecipeImport(incoming, [], snapshot)
    await commitRecipeImport(previewRecipeImport(incoming, [], snapshot), accept, false)
    await expect(commitRecipeImport(stale, accept, false)).rejects.toThrow('配方库已改变')
    const preview = previewRecipeImport(incoming, [{ code: 'INVALID', severity: 'error', recipeKey: 'bad', path: '/recipes/2', message: 'Invalid recipe' }], await readRecipeLibrary())
    await expect(commitRecipeImport(preview, accept, false)).rejects.toThrow('排除无效')
    await expect(commitRecipeImport(preview, accept, true)).resolves.toHaveLength(2)
  })

  it('rolls back entries and heads when writing the acknowledgement fails', async () => {
    const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const failure = vi.spyOn(db.recipeLibraryImports, 'add').mockRejectedValueOnce(new Error('storage failure'))
    await expect(commitRecipeImport(preview, accept, false)).rejects.toThrow('storage failure')
    failure.mockRestore()
    expect(await readRecipeLibrary()).toMatchObject({ entries: [], heads: [], issues: [] })
    expect(await db.recipeLibraryImports.count()).toBe(0)
    await expect(commitRecipeImport(preview, accept, false)).resolves.toHaveLength(2)
  })
})

it.each(['item:custom', 'item_custom'])('validates unused category declarations before trimming old DB records: %s', async category => {
  const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
  const entry = preview.rows[0]!.candidate
  entry.registry.categories[category] = { ...entry.registry.categories.item!, id: category, displayName: 'Retained', base_unit: 'g', themeColor: 'red', preferred_time_base: 'per_cycle' }
  await db.recipeLibraryEntries.add(entry)
  if (category.includes(':')) expect(await readRecipeLibrary()).toMatchObject({ entries: [], issues: [expect.objectContaining({ kind: 'entry', key: entry.id })] })
  else expect((await readRecipeLibrary()).entries).toHaveLength(1)
  expect(await db.recipeLibraryEntries.get(entry.id)).toEqual(entry)
})

it.each(['name', 'tags', 'createdAt', 'environment', 'recipe', 'registry'] as const)('isolates malformed %s without dropping stored records', async field => {
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  await commitRecipeImport(plan, accept, false)
  const original = plan.rows[0]!.candidate
  const damaged = { ...original, [field]: null }
  await db.recipeLibraryEntries.put(damaged as never)
  const snapshot = await readRecipeLibrary()
  expect(snapshot.entries).toHaveLength(1)
  expect(currentLibraryEntries(snapshot)).toHaveLength(1)
  expect(snapshot.issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'entry', key: original.id }),
    expect.objectContaining({ kind: 'head', key: JSON.stringify([original.sourceId, original.recipeId]) }),
  ]))
  expect(await db.recipeLibraryEntries.get(original.id)).toEqual(damaged)
})

it('makes healthy orphan history explicitly recoverable without selecting a current record on read', async () => {
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  await commitRecipeImport(plan, accept, false)
  const original = plan.rows[0]!.candidate
  const key = JSON.stringify([original.sourceId, original.recipeId])
  await db.recipeLibraryHeads.put({ key, entryId: 'missing' })
  const before = await readRecipeLibrary()
  expect(currentLibraryEntries(before)).toHaveLength(1)
  expect(before.entries).toHaveLength(2)
  expect(before.issues).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'orphan', key: original.id })]))
  expect(await db.recipeLibraryHeads.get(key)).toEqual({ key, entryId: 'missing' })
  const restore = previewLibraryHistoryRestore(original.id, before)
  expect(restore.rows[0]!.status).toBe('repair')
  await expect(commitRecipeImport(restore, { [original.recipeId]: 'keep' }, false)).rejects.toThrow('没有可保留')
  await commitRecipeImport(restore, { [original.recipeId]: 'accept' }, false)
  expect(currentLibraryEntries(await readRecipeLibrary())).toHaveLength(2)
  expect(await db.recipeLibraryEntries.count()).toBe(2)
})

it('does not expose an entry through a mismatched source head', async () => {
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  await commitRecipeImport(plan, accept, false)
  const first = plan.rows[0]!.candidate, second = plan.rows[1]!.candidate
  const key = JSON.stringify([first.sourceId, first.recipeId])
  await db.recipeLibraryHeads.put({ key, entryId: second.id })
  const read = await readRecipeLibrary()
  expect(read.issues).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'head', key })]))
  expect(currentLibraryEntries(read).map(entry => entry.id)).toEqual([second.id])
  expect(read.entries).toHaveLength(2)
})

it('keeps healthy reads and writes available around damaged non-JSON storage', async () => {
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  await commitRecipeImport(plan, accept, false)
  const bad = { ...plan.rows[0]!.candidate, id: 'non-json', recipe: null, extra: new Date(0) }
  await db.recipeLibraryEntries.add(bad as never)
  const read = await readRecipeLibrary()
  expect(read.entries).toHaveLength(2)
  expect(read.issues).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'entry', key: 'non-json' })]))
  await commitRecipeImport(previewRecipeImport(parse(), [], read), accept, false)
  expect(await db.recipeLibraryEntries.get('non-json')).toEqual(bad)
})

it.each([
  { table: 'recipeLibraryEntries', field: 'id', kind: 'entry', key: 42 },
  { table: 'recipeLibraryEntries', field: 'id', kind: 'entry', key: ['damaged', 42] },
  { table: 'recipeLibraryHeads', field: 'key', kind: 'head', key: 42 },
  { table: 'recipeLibraryHeads', field: 'key', kind: 'head', key: ['damaged', 42] },
])('isolates a non-string $kind identity ($key) without deleting storage', async ({ table, field, kind, key }) => {
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  await commitRecipeImport(plan, accept, false)
  const before = await readRecipeLibrary()
  const damaged = { [field]: key }
  // IndexedDB accepts numeric/array keys even though the application requires strings.
  await new Promise<void>((resolve, reject) => {
    const transaction = db.backendDB().transaction(table, 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    transaction.objectStore(table).put(damaged)
  })
  const inspected = await readRecipeLibrary()
  expect(currentLibraryEntries(inspected)).toEqual(currentLibraryEntries(before))
  expect(inspected.storage).toEqual(before.storage)
  expect(inspected.issues).toEqual([expect.objectContaining({ kind, key: String(key) })])
  await commitRecipeImport(previewRecipeImport(parse(), [], inspected), accept, false)
  const retained = await new Promise<unknown>((resolve, reject) => {
    const request = db.backendDB().transaction(table).objectStore(table).get(key)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  expect(retained).toEqual(damaged)
})

it('rejects a new import candidate colliding with a quarantined record instead of activating that record', async () => {
  const incoming = parse()
  const plan = previewRecipeImport(incoming, [], await readRecipeLibrary())
  const bad = { ...plan.rows[0]!.candidate, recipe: null }
  await db.recipeLibraryEntries.add(bad as never)
  const fresh = previewRecipeImport(incoming, [], await readRecipeLibrary())
  fresh.rows[0]!.candidate.id = bad.id
  await expect(commitRecipeImport(fresh, accept, false)).rejects.toThrow()
  expect(await db.recipeLibraryEntries.toArray()).toEqual([bad])
  expect(await db.recipeLibraryHeads.count()).toBe(0)
  expect(await db.recipeLibraryImports.count()).toBe(0)
})

it.each(['recipe', 'metadata', 'contentKey', 'row-recipe', 'reuse-source'] as const)('rejects a pre-call corrupted import plan: %s', async mutation => {
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  const row = plan.rows[0]!
  if (mutation === 'recipe') Object.assign(row.candidate, { recipe: null })
  if (mutation === 'metadata') row.candidate.id = ''
  if (mutation === 'contentKey') row.candidate.contentKey = 'forged'
  if (mutation === 'row-recipe') row.recipeId = 'other'
  if (mutation === 'reuse-source') row.reusable = { ...row.candidate, sourceId: 'other' }
  await expect(commitRecipeImport(plan, accept, false)).rejects.toThrow()
  expect(await db.recipeLibraryEntries.count()).toBe(0)
  expect(await db.recipeLibraryHeads.count()).toBe(0)
  expect(await db.recipeLibraryImports.count()).toBe(0)
})

it.each(['head', 'existing', 'reusable'] as const)('rejects an import reference inconsistent with retained storage: %s', async mutation => {
  await commitRecipeImport(previewRecipeImport(parse(), [], await readRecipeLibrary()), accept, false)
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  const row = plan.rows[0]!
  if (mutation === 'head') row.existing = undefined
  if (mutation === 'existing') row.existing = { ...row.existing!, sourceName: 'Changed retained metadata' }
  if (mutation === 'reusable') row.reusable = { ...row.reusable!, sourceName: 'Changed retained metadata' }
  const before = await Promise.all([db.recipeLibraryEntries.toArray(), db.recipeLibraryHeads.toArray(), db.recipeLibraryImports.toArray()])
  await expect(commitRecipeImport(plan, accept, false)).rejects.toThrow('引用不一致')
  expect(await Promise.all([db.recipeLibraryEntries.toArray(), db.recipeLibraryHeads.toArray(), db.recipeLibraryImports.toArray()])).toEqual(before)
})
