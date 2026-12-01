import { fixtureValue } from '../../../fixtures/assertions'
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as idGenerator from '@/common/utils/id'
import { db } from '@/common/db/omniflowDb'
import examplePackage from '../../../fixtures/recipes/basic-library.json?raw'
import exampleFixture from '../../../fixtures/recipes/basic-library.json'
import { parseRecipePackage } from './recipePackage'
import {
  commitRecipeImport,
  currentLibraryEntries,
  libraryEntryContentKey,
  libraryEntryHistory,
  previewLibraryHistoryRestore,
  previewRecipeImport,
  readRecipeLibrary,
} from './library'
import { captureDocument } from '@/features/file-io/captureDocument'

beforeEach(async () => {
  await db.transaction(
    'rw',
    db.recipeLibraryEntries,
    db.recipeLibraryHeads,
    db.recipeLibraryImports,
    async () => {
      await db.recipeLibraryEntries.clear()
      await db.recipeLibraryHeads.clear()
      await db.recipeLibraryImports.clear()
    },
  )
})

/**
 * Require a valid recipe package before inspecting its library behavior.
 * @param text - Serialized recipe package fixture.
 * @returns The parsed package after checking its issue list.
 */
const parse = (text = examplePackage) => {
  const result = parseRecipePackage(text)
  expect(result.issues).toEqual([])
  return fixtureValue(result.package)
}
const accept = { 'crush-ore': 'accept', 'electric-smelting': 'accept' } as const

describe('local library import transactions', () => {
  it('keeps the source recipe ID as the library name for an unnamed package recipe', async () => {
    const fixture = {
      ...exampleFixture,
      recipes: exampleFixture.recipes.map(recipe => ({ ...recipe, name: undefined })),
    }
    const incoming = parse(JSON.stringify(fixture))
    const preview = previewRecipeImport(incoming, [], await readRecipeLibrary())
    await commitRecipeImport(preview, accept, false)
    const { entries } = await readRecipeLibrary()
    expect(entries).toHaveLength(fixture.recipes.length)
    for (const entry of entries) expect(entry.name).toBe(entry.recipeId)
  })

  it('uses the previewed source content after the parsed package is changed', async () => {
    const incoming = parse()
    const snapshot = await readRecipeLibrary()
    const preview = previewRecipeImport(incoming, [], snapshot)
    const expected = structuredClone(preview.rows.map(row => row.candidate))
    incoming.recipes.splice(0)
    const ids = await commitRecipeImport(preview, accept, false)
    expect(await db.recipeLibraryEntries.bulkGet(ids)).toEqual(expected)
    expect(await commitRecipeImport(preview, accept, false)).toEqual(ids)
  })

  it('requires the original preview object as the commit credential', async () => {
    const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
    await expect(commitRecipeImport(structuredClone(preview), accept, false)).rejects.toThrow(
      '重新预览',
    )
    expect(await db.recipeLibraryEntries.count()).toBe(0)
  })

  it('captures user decisions before asynchronous storage', async () => {
    const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const decisions: Record<string, 'accept' | 'keep' | 'exclude'> = { ...accept }
    const pending = commitRecipeImport(preview, decisions, false)
    decisions['crush-ore'] = 'exclude'
    const ids = await pending
    expect(ids).toHaveLength(2)
    expect(await commitRecipeImport(preview, accept, false)).toEqual(ids)
    await expect(commitRecipeImport(preview, decisions, false)).rejects.toThrow('已经保存')
  })

  it.each(['keep', 'accept'] as const)(
    'uses the previewed catalog names for %s',
    async decision => {
      await commitRecipeImport(
        previewRecipeImport(parse(), [], await readRecipeLibrary()),
        accept,
        false,
      )
      const snapshot = await readRecipeLibrary()
      const preview = previewRecipeImport(parse(), [], snapshot)
      const expected = preview.rows.map(row => row.existing?.id)
      const previewedNames = preview.rows.map(row => row.existing?.name)
      for (const entry of snapshot.entries) entry.name = 'Changed after preview'
      const decisions = { 'crush-ore': decision, 'electric-smelting': decision }
      expect(await commitRecipeImport(preview, decisions, false)).toEqual(expected)
      expect(
        await Promise.all(
          expected.map(id =>
            id
              ? db.recipeLibraryEntries.get(id).then(entry => entry?.name)
              : Promise.resolve(undefined),
          ),
        ),
      ).toEqual(previewedNames)
      expect(await db.recipeLibraryEntries.count()).toBe(2)
    },
  )

  it('serializes concurrent retries and rejects another plan from the same baseline', async () => {
    const snapshot = await readRecipeLibrary()
    const first = previewRecipeImport(parse(), [], snapshot)
    const other = previewRecipeImport(parse(), [], snapshot)
    const results = await Promise.allSettled([
      commitRecipeImport(first, accept, false),
      commitRecipeImport(first, accept, false),
      commitRecipeImport(other, accept, false),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(2)
    expect(results.filter(result => result.status === 'rejected')).toMatchObject([
      { reason: { message: '配方库已改变，请重新预览后再保存或恢复。' } },
    ])
    expect(await db.recipeLibraryEntries.count()).toBe(2)
    expect(await db.recipeLibraryHeads.count()).toBe(2)
    expect(await db.recipeLibraryImports.count()).toBe(1)
  })

  it('reviews and restores retained content without copying records or changing the canvas', async () => {
    const canvas = captureDocument()
    const first = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const ids = await commitRecipeImport(first, accept, false)
    const changed = structuredClone(exampleFixture)
    changed.recipes = changed.recipes.map((recipe, index) =>
      index === 0 ? { ...recipe, duration_seconds: 7 } : recipe,
    )
    await commitRecipeImport(
      previewRecipeImport(parse(JSON.stringify(changed)), [], await readRecipeLibrary()),
      accept,
      false,
    )
    const snapshot = await readRecipeLibrary()
    const active = fixtureValue(
      currentLibraryEntries(snapshot).find(entry => entry.recipeId === 'crush-ore'),
    )
    expect(libraryEntryHistory(active, snapshot).map(entry => entry.id)).toEqual([ids[0]])
    const preview = previewLibraryHistoryRestore(fixtureValue(ids[0]), snapshot)
    expect(preview.rows[0].existing?.recipe.duration_seconds).toBe(7)
    expect(preview.rows[0].candidate.recipe.duration_seconds).toBe(2)
    expect(await readRecipeLibrary()).toEqual(snapshot)
    await commitRecipeImport(preview, { 'crush-ore': 'accept' }, false)
    await commitRecipeImport(preview, { 'crush-ore': 'accept' }, false)
    const restored = await readRecipeLibrary()
    expect(currentLibraryEntries(restored).find(entry => entry.recipeId === 'crush-ore')?.id).toBe(
      ids[0],
    )
    expect(restored.entries).toHaveLength(3)
    expect(
      libraryEntryHistory(
        fixtureValue(restored.entries.find(entry => entry.id === ids[0])),
        restored,
      ).map(entry => entry.id),
    ).toEqual([active.id])
    expect(captureDocument()).toEqual(canvas)
    expect(() => previewLibraryHistoryRestore(fixtureValue(ids[0]), restored)).toThrow(
      '已是当前内容',
    )
    expect(() => previewLibraryHistoryRestore('missing', restored)).toThrow('已不存在')
  })

  it('rejects a historical restore preview after another import switches active content', async () => {
    const ids = await commitRecipeImport(
      previewRecipeImport(parse(), [], await readRecipeLibrary()),
      accept,
      false,
    )
    const changed = structuredClone(exampleFixture)
    changed.recipes = changed.recipes.map((recipe, index) =>
      index === 0 ? { ...recipe, duration_seconds: 7 } : recipe,
    )
    await commitRecipeImport(
      previewRecipeImport(parse(JSON.stringify(changed)), [], await readRecipeLibrary()),
      accept,
      false,
    )
    const preview = previewLibraryHistoryRestore(fixtureValue(ids[0]), await readRecipeLibrary())
    changed.recipes = changed.recipes.map((recipe, index) =>
      index === 0 ? { ...recipe, duration_seconds: 9 } : recipe,
    )
    await commitRecipeImport(
      previewRecipeImport(parse(JSON.stringify(changed)), [], await readRecipeLibrary()),
      accept,
      false,
    )
    const before = await readRecipeLibrary()
    await expect(commitRecipeImport(preview, { 'crush-ore': 'accept' }, false)).rejects.toThrow(
      '配方库已改变',
    )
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
    const input = structuredClone(exampleFixture)
    input.recipes = input.recipes.slice(0, 1)
    const first = previewRecipeImport(parse(JSON.stringify(input)), [], await readRecipeLibrary())
    await commitRecipeImport(first, accept, false)
    const next = previewRecipeImport(parse(), [], await readRecipeLibrary())
    expect(fixtureValue(next.rows[0]).status).toBe('reuse')
    expect(fixtureValue(next.rows[1]).status).toBe('new')
  })

  it('requires a conflict decision and keeps the earlier immutable content after replacement', async () => {
    const first = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const oldIds = await commitRecipeImport(first, accept, false)
    const changed = structuredClone(exampleFixture)
    changed.recipes = changed.recipes.map((recipe, index) =>
      index === 0 ? { ...recipe, duration_seconds: 7 } : recipe,
    )
    const next = previewRecipeImport(parse(JSON.stringify(changed)), [], await readRecipeLibrary())
    expect(fixtureValue(next.rows[0]).status).toBe('conflict')
    await expect(commitRecipeImport(next, {}, false)).rejects.toThrow('请决定')
    const ids = await commitRecipeImport(next, accept, false)
    const newId = fixtureValue(ids[0])
    const oldId = fixtureValue(oldIds[0])
    expect(newId).not.toBe(oldId)
    expect(fixtureValue(await db.recipeLibraryEntries.get(newId)).recipe.duration_seconds).toBe(7)
    expect(fixtureValue(await db.recipeLibraryEntries.get(oldId)).recipe.duration_seconds).toBe(2)
    expect(await db.recipeLibraryEntries.count()).toBe(3)
    await expect(
      commitRecipeImport(next, { ...accept, 'crush-ore': 'keep' }, false),
    ).rejects.toThrow('已经保存')
  })

  it('rejects a stale preview and requires explicit exclusion of invalid entries', async () => {
    const incoming = parse()
    const snapshot = await readRecipeLibrary()
    const stale = previewRecipeImport(incoming, [], snapshot)
    await commitRecipeImport(previewRecipeImport(incoming, [], snapshot), accept, false)
    await expect(commitRecipeImport(stale, accept, false)).rejects.toThrow('配方库已改变')
    const preview = previewRecipeImport(
      incoming,
      [
        {
          code: 'INVALID',
          severity: 'error',
          recipeKey: 'bad',
          path: '/recipes/2',
          message: 'Invalid recipe',
        },
      ],
      await readRecipeLibrary(),
    )
    await expect(commitRecipeImport(preview, accept, false)).rejects.toThrow('排除无效')
    await expect(commitRecipeImport(preview, accept, true)).resolves.toHaveLength(2)
  })

  it('rolls back entries and heads when writing the acknowledgement fails', async () => {
    const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const failure = vi
      .spyOn(db.recipeLibraryImports, 'add')
      .mockRejectedValueOnce(new Error('storage failure'))
    await expect(commitRecipeImport(preview, accept, false)).rejects.toThrow('storage failure')
    failure.mockRestore()
    expect(await readRecipeLibrary()).toMatchObject({ entries: [], heads: [], issues: [] })
    expect(await db.recipeLibraryImports.count()).toBe(0)
    await expect(commitRecipeImport(preview, accept, false)).resolves.toHaveLength(2)
  })
})

it('rejects library content whose modifier state is not executable', async () => {
  const candidate = fixtureValue(
    previewRecipeImport(parse(), [], await readRecipeLibrary()).rows[0],
  ).candidate
  const content = {
    name: candidate.name,
    tags: candidate.tags,
    recipe: candidate.recipe,
    environment: candidate.environment,
    registry: candidate.registry,
  }
  expect(() => libraryEntryContentKey(content)).not.toThrow()
  delete content.recipe.active_modifiers
  expect(() => libraryEntryContentKey(content)).not.toThrow()
  const invalid = structuredClone(content)
  invalid.recipe.active_modifiers = [
    { instance_id: 'chance', definition_id: 'chance_output', uiState: { probability: 'invalid' } },
  ]
  expect(() => libraryEntryContentKey(invalid)).toThrow(/chance.*chance_output.*probability/)
  const unknown = structuredClone(content)
  unknown.recipe.active_modifiers = [
    { instance_id: 'missing', definition_id: 'unknown_modifier', uiState: {} },
  ]
  expect(() => libraryEntryContentKey(unknown)).toThrow('Unknown modifier: unknown_modifier')
})

it.each(['item:custom', 'item_custom'])(
  'validates unused category declarations before trimming old DB records: %s',
  async category => {
    const preview = previewRecipeImport(parse(), [], await readRecipeLibrary())
    const entry = fixtureValue(preview.rows[0]).candidate
    entry.registry.categories[category] = {
      ...fixtureValue(entry.registry.categories.item),
      id: category,
      displayName: 'Retained',
      base_unit: 'g',
      themeColor: 'red',
      preferred_time_base: 'per_cycle',
    }
    await db.recipeLibraryEntries.add(entry)
    if (category.includes(':'))
      expect(await readRecipeLibrary()).toMatchObject({
        entries: [],
        issues: [expect.objectContaining({ kind: 'entry', key: entry.id })],
      })
    else expect((await readRecipeLibrary()).entries).toHaveLength(1)
    expect(await db.recipeLibraryEntries.get(entry.id)).toEqual(entry)
  },
)

it.each(['name', 'tags', 'createdAt', 'environment', 'recipe', 'registry'] as const)(
  'isolates malformed %s without dropping stored records',
  async field => {
    const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
    await commitRecipeImport(plan, accept, false)
    const original = fixtureValue(plan.rows[0]).candidate
    const damaged = { ...original, [field]: null }
    await db.recipeLibraryEntries.put(damaged)
    const snapshot = await readRecipeLibrary()
    expect(snapshot.entries).toHaveLength(1)
    expect(currentLibraryEntries(snapshot)).toHaveLength(1)
    expect(snapshot.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'entry', key: original.id }),
        expect.objectContaining({
          kind: 'head',
          key: JSON.stringify([original.sourceId, original.recipeId]),
        }),
      ]),
    )
    expect(await db.recipeLibraryEntries.get(original.id)).toEqual(damaged)
  },
)

it('makes healthy orphan history explicitly recoverable without selecting a current record on read', async () => {
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  await commitRecipeImport(plan, accept, false)
  const original = fixtureValue(plan.rows[0]).candidate
  const key = JSON.stringify([original.sourceId, original.recipeId])
  await db.recipeLibraryHeads.put({ key, entryId: 'missing' })
  const before = await readRecipeLibrary()
  expect(currentLibraryEntries(before)).toHaveLength(1)
  expect(before.entries).toHaveLength(2)
  expect(before.issues).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: 'orphan', key: original.id })]),
  )
  expect(await db.recipeLibraryHeads.get(key)).toEqual({ key, entryId: 'missing' })
  const restore = previewLibraryHistoryRestore(original.id, before)
  expect(restore.rows[0].status).toBe('repair')
  await expect(commitRecipeImport(restore, { [original.recipeId]: 'keep' }, false)).rejects.toThrow(
    '没有可保留',
  )
  await commitRecipeImport(restore, { [original.recipeId]: 'accept' }, false)
  expect(currentLibraryEntries(await readRecipeLibrary())).toHaveLength(2)
  expect(await db.recipeLibraryEntries.count()).toBe(2)
})

it('does not expose an entry through a mismatched source head', async () => {
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  await commitRecipeImport(plan, accept, false)
  const first = fixtureValue(plan.rows[0]).candidate,
    second = fixtureValue(plan.rows[1]).candidate
  const key = JSON.stringify([first.sourceId, first.recipeId])
  await db.recipeLibraryHeads.put({ key, entryId: second.id })
  const read = await readRecipeLibrary()
  expect(read.issues).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: 'head', key })]),
  )
  expect(currentLibraryEntries(read).map(entry => entry.id)).toEqual([second.id])
  expect(read.entries).toHaveLength(2)
})

it('keeps healthy reads and writes available around damaged non-JSON storage', async () => {
  const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
  await commitRecipeImport(plan, accept, false)
  const bad = {
    ...fixtureValue(plan.rows[0]).candidate,
    id: 'non-json',
    recipe: null,
    extra: new Date(0),
  }
  await db.recipeLibraryEntries.add(bad as never)
  const read = await readRecipeLibrary()
  expect(read.entries).toHaveLength(2)
  expect(read.issues).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: 'entry', key: 'non-json' })]),
  )
  await commitRecipeImport(previewRecipeImport(parse(), [], read), accept, false)
  expect(await db.recipeLibraryEntries.get('non-json')).toEqual(bad)
})

it.each([
  { table: 'recipeLibraryEntries', field: 'id', kind: 'entry', key: 42 },
  { table: 'recipeLibraryEntries', field: 'id', kind: 'entry', key: ['damaged', 42] },
  { table: 'recipeLibraryHeads', field: 'key', kind: 'head', key: 42 },
  { table: 'recipeLibraryHeads', field: 'key', kind: 'head', key: ['damaged', 42] },
])(
  'isolates a non-string $kind identity ($key) without deleting storage',
  async ({ table, field, kind, key }) => {
    const plan = previewRecipeImport(parse(), [], await readRecipeLibrary())
    await commitRecipeImport(plan, accept, false)
    const before = await readRecipeLibrary()
    const damaged = { [field]: key }
    // IndexedDB accepts numeric/array keys even though the application requires strings.
    await new Promise<void>((resolve, reject) => {
      const transaction = db.backendDB().transaction(table, 'readwrite')
      /**
       * Resolve after the direct IndexedDB write commits.
       * @returns {void}
       */
      transaction.oncomplete = () => resolve()
      /**
       * Propagate the transaction error when the fixture write aborts.
       * @returns {void}
       */
      transaction.onabort = () =>
        reject(
          transaction.error ?? new Error('Raw library write aborted without an IndexedDB error'),
        )
      transaction.objectStore(table).put(damaged)
    })
    const inspected = await readRecipeLibrary()
    expect(currentLibraryEntries(inspected)).toEqual(currentLibraryEntries(before))
    expect(inspected.storage).toEqual(before.storage)
    expect(inspected.issues).toEqual([expect.objectContaining({ kind, key: String(key) })])
    await commitRecipeImport(previewRecipeImport(parse(), [], inspected), accept, false)
    const retained = await new Promise<unknown>((resolve, reject) => {
      const request = db.backendDB().transaction(table).objectStore(table).get(key)
      /**
       * Resolve with the raw record returned by IndexedDB.
       * @returns {void}
       */
      request.onsuccess = () => resolve(request.result)
      /**
       * Reject when the raw record read fails.
       * @returns {void}
       */
      request.onerror = () =>
        reject(request.error ?? new Error('Raw library read failed without an IndexedDB error'))
    })
    expect(retained).toEqual(damaged)
  },
)

it('rejects a new import candidate colliding with a quarantined record instead of activating that record', async () => {
  const incoming = parse()
  const plan = previewRecipeImport(incoming, [], await readRecipeLibrary())
  const bad = { ...fixtureValue(plan.rows[0]).candidate, recipe: null }
  await db.recipeLibraryEntries.add(bad as never)
  // Exercise a generated-ID collision with quarantined storage at the database unique key boundary.
  const generate = vi
    .spyOn(idGenerator, 'generateId')
    .mockReturnValueOnce('collision-preview')
    .mockReturnValueOnce(bad.id)
  const fresh = previewRecipeImport(incoming, [], await readRecipeLibrary())
  generate.mockRestore()
  await expect(commitRecipeImport(fresh, accept, false)).rejects.toMatchObject({
    name: 'ConstraintError',
  })
  expect(await db.recipeLibraryEntries.toArray()).toEqual([bad])
  expect(await db.recipeLibraryHeads.count()).toBe(0)
  expect(await db.recipeLibraryImports.count()).toBe(0)
})
