import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import sample from '../../../fixtures/recipes/basic-library.json?raw'
import { db } from '@/common/db/omniflowDb'
import { parseRecipePackage } from './recipePackage'
import { commitRecipeImport, currentLibraryEntries, previewRecipeImport, readRecipeLibrary } from './library'
import { commitLibraryRestore, exportRecipeLibrary, parseLibraryBackup, previewLibraryRestore } from './libraryBackup'

const accept = { 'crush-ore': 'accept', 'electric-smelting': 'accept' } as const
const clear = async () => {
  await db.recipeLibraryEntries.clear(); await db.recipeLibraryHeads.clear(); await db.recipeLibraryImports.clear()
}
const importSample = async (text = sample) => {
  const parsed = parseRecipePackage(text)
  expect(parsed.issues).toEqual([])
  return commitRecipeImport(previewRecipeImport(parsed.package!, [], await readRecipeLibrary()), accept, false)
}
beforeEach(clear)

describe('library backup and recovery', () => {
  it('exports all history without derived fields and restores independently into an empty library', async () => {
    const originalIds = await importSample()
    const changed = JSON.parse(sample)
    changed.recipes[0].duration_seconds = 9
    await importSample(JSON.stringify(changed))
    const source = await readRecipeLibrary()
    const text = exportRecipeLibrary(source)
    expect(text).not.toContain('contentKey')
    expect(text).not.toContain('base_inputs')
    const restored = parseLibraryBackup(text)
    expect(restored.entries.map(entry => entry.contentKey)).toEqual(source.entries.map(entry => entry.contentKey))
    expect(exportRecipeLibrary(restored)).toBe(text)
    await clear()
    const plan = previewLibraryRestore(restored, await readRecipeLibrary())
    const decisions = Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const]))
    expect(await commitLibraryRestore(plan, decisions)).toHaveLength(3)
    expect(exportRecipeLibrary(await readRecipeLibrary())).toBe(text)
    expect((await db.recipeLibraryEntries.get(originalIds[0]))?.recipe.duration_seconds).toBe(2)
    expect(currentLibraryEntries(await readRecipeLibrary()).find(entry => entry.recipeId === 'crush-ore')?.recipe.duration_seconds).toBe(9)
    expect(await commitLibraryRestore(plan, decisions)).toHaveLength(3)
  })

  it('preserves local-only entries and requires a choice when the backup active content differs', async () => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    const changed = JSON.parse(sample)
    changed.recipes[0].duration_seconds = 9
    await importSample(JSON.stringify(changed))
    const another = JSON.parse(sample)
    another.source.id = 'other:recipes'
    await importSample(JSON.stringify(another))
    const before = await readRecipeLibrary()
    const plan = previewLibraryRestore(backup, before)
    expect(plan.additions).toEqual([])
    expect(plan.rows.find(row => row.incoming.recipeId === 'crush-ore')?.status).toBe('conflict')
    await expect(commitLibraryRestore(plan, {})).rejects.toThrow('请决定')
    await commitLibraryRestore(plan, Object.fromEntries(plan.rows.map(row => [row.key, 'keep' as const])))
    expect(await readRecipeLibrary()).toEqual(before)
    const restoreOld = previewLibraryRestore(backup, await readRecipeLibrary())
    await commitLibraryRestore(restoreOld, Object.fromEntries(restoreOld.rows.map(row => [row.key, 'accept' as const])))
    const current = currentLibraryEntries(await readRecipeLibrary())
    expect(current).toHaveLength(4)
    expect(current.find(entry => entry.sourceId === 'omniflow:examples' && entry.recipeId === 'crush-ore')?.recipe.duration_seconds).toBe(2)
  })

  it('remaps conflicting record IDs while preserving source references', async () => {
    await importSample()
    const local = await readRecipeLibrary()
    const backup = parseLibraryBackup(exportRecipeLibrary(local))
    backup.entries[0].sourceId = 'backup:other'
    backup.heads.find(head => head.entryId === backup.entries[0].id)!.key = JSON.stringify(['backup:other', backup.entries[0].recipeId])
    const plan = previewLibraryRestore(backup, local)
    expect(plan.additions).toHaveLength(1)
    expect(plan.additions[0].id).not.toBe(backup.entries[0].id)
    await commitLibraryRestore(plan, Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const])))
    expect(currentLibraryEntries(await readRecipeLibrary())).toHaveLength(3)
  })

  it('rejects malformed identities, unknown fields, invalid units and missing fixed identities', async () => {
    await importSample()
    const backup = JSON.parse(exportRecipeLibrary(await readRecipeLibrary()))
    const bad = (edit: (value: typeof backup) => void) => {
      const value = structuredClone(backup); edit(value)
      expect(() => parseLibraryBackup(JSON.stringify(value))).toThrow()
    }
    bad(value => { value.schema_version = 2 })
    bad(value => { value.extra = true })
    bad(value => { value.entries.push(value.entries[0]) })
    bad(value => { value.heads[0].entryId = 'missing' })
    bad(value => { value.heads[0].key = 'wrong-source' })
    bad(value => { value.entries[0].content.environment.definitions = ['unknown-unit'] })
    bad(value => { value.entries[0].content.domain.definitions.d0.duration_seconds = 0 })
    bad(value => { value.entries[0].content.domain.definitions.d0.inputs[0].amount = -1 })
    bad(value => { value.entries.find((entry: { recipeId: string }) => entry.recipeId === 'electric-smelting').content.domain.recipes.template.portIds.fixed = {} })
    expect(await db.recipeLibraryEntries.count()).toBe(2)
  })

  it('rejects stale previews and rolls back all restored data on a storage failure', async () => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    await clear()
    const stale = previewLibraryRestore(backup, await readRecipeLibrary())
    await importSample()
    await expect(commitLibraryRestore(stale, Object.fromEntries(stale.rows.map(row => [row.key, 'accept' as const])))).rejects.toThrow('配方库已改变')
    await clear()
    const plan = previewLibraryRestore(backup, await readRecipeLibrary())
    const decisions = Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const]))
    const failure = vi.spyOn(db.recipeLibraryImports, 'add').mockRejectedValueOnce(new Error('quota'))
    await expect(commitLibraryRestore(plan, decisions)).rejects.toThrow('quota')
    failure.mockRestore()
    expect(await readRecipeLibrary()).toEqual({ entries: [], heads: [] })
    await expect(commitLibraryRestore(plan, decisions)).resolves.toHaveLength(2)
  })
})
