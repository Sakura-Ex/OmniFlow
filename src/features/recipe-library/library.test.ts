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
    expect(await readRecipeLibrary()).toEqual({ entries: [], heads: [] })
    expect(await db.recipeLibraryImports.count()).toBe(0)
    await expect(commitRecipeImport(preview, accept, false)).resolves.toHaveLength(2)
  })
})
