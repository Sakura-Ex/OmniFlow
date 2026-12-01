import { fixtureValue } from '../../../fixtures/assertions'
import 'fake-indexeddb/auto'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import sample from '../../../fixtures/recipes/basic-library.json?raw'
import type sampleFixture from '../../../fixtures/recipes/basic-library.json'
import type { z } from 'zod'
import { db } from '@/common/db/omniflowDb'
import { parseRecipePackage } from './recipePackage'
import {
  commitRecipeImport,
  currentLibraryEntries,
  previewRecipeImport,
  readRecipeLibrary,
} from './library'
import {
  commitLibraryRestore,
  exportRecipeLibrary,
  parseLibraryBackup,
  previewLibraryRestore,
} from './libraryBackup'
import type { libraryEntryMetadataSchema, libraryRecipeContentSchema } from './libraryRecipeContent'

/** Portable exporter output, before backup parsing reconstructs library records. */
type PortableLibraryBackup = {
  format: 'omniflow.recipe-library-backup'
  schema_version: 1
  entries: (z.infer<typeof libraryEntryMetadataSchema> & {
    content: z.infer<typeof libraryRecipeContentSchema>
  })[]
  heads: { key: string; entryId: string }[]
}

// exportRecipeLibrary validates the complete wire document before returning JSON.
// Keep its portable shape: parseLibraryBackup reconstructs entries and drops content.
/**
 * Round-trip a catalog through the portable backup exporter into a mutable fixture.
 * @param snapshot - Library catalog to export.
 * @returns The parsed portable backup.
 */
const exportedBackup = (
  snapshot: Parameters<typeof exportRecipeLibrary>[0],
): PortableLibraryBackup => JSON.parse(exportRecipeLibrary(snapshot)) as PortableLibraryBackup
// The maintained JSON fixture is also imported as a type, so edits retain its shape.
/**
 * Create a mutable copy of the sample recipe package.
 * @returns Parsed sample package data.
 */
const samplePackage = () => JSON.parse(sample) as typeof sampleFixture

const accept = { 'crush-ore': 'accept', 'electric-smelting': 'accept' } as const
/**
 * Empty entries, heads, and import logs before exercising backup behavior.
 * @returns A promise that settles after the three tables are cleared.
 */
const clear = async () => {
  await db.recipeLibraryEntries.clear()
  await db.recipeLibraryHeads.clear()
  await db.recipeLibraryImports.clear()
}
/**
 * Import valid fixture recipes into the current test catalog.
 * @param text - Serialized recipe package, defaulting to the sample.
 * @returns The committed recipe import result.
 */
const importSample = async (text = sample) => {
  const parsed = parseRecipePackage(text)
  expect(parsed.issues).toEqual([])
  return commitRecipeImport(
    previewRecipeImport(fixtureValue(parsed.package), [], await readRecipeLibrary()),
    accept,
    false,
  )
}
beforeEach(clear)

describe('library backup and recovery', () => {
  it.each(['empty-output', 'zero-input', 'zero-output'] as const)(
    'rejects nonproductive template content in a backup: %s',
    async mutation => {
      await importSample()
      const before = await readRecipeLibrary()
      const backup = exportedBackup(before)
      const entry = backup.entries.find(entry => entry.recipeId === 'crush-ore')
      assert.isDefined(entry)
      const domain = entry.content.domain
      const definition = domain.definitions.d0
      assert.isDefined(definition)
      if (mutation === 'empty-output') {
        definition.outputs = []
        const template = domain.recipes.template
        assert.isDefined(template)
        template.portIds.outputs = []
      }
      if (mutation === 'zero-input') {
        const [input] = definition.inputs
        assert.isDefined(input)
        input.amount = 0
      }
      if (mutation === 'zero-output') {
        const [output] = definition.outputs
        assert.isDefined(output)
        output.amount = 0
      }
      expect(() => parseLibraryBackup(JSON.stringify(backup))).toThrow()
      expect(await readRecipeLibrary()).toEqual(before)
    },
  )

  it('uses previewed backup content after the source backup is changed', async () => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    await clear()
    const current = await readRecipeLibrary()
    const plan = previewLibraryRestore(backup, current)
    const expected = structuredClone(plan)
    const decisions = Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const]))
    backup.entries.splice(0)
    const ids = await commitLibraryRestore(plan, decisions)
    expect(ids).toEqual(expected.entryIds)
    expect(await db.recipeLibraryEntries.bulkGet(ids)).toEqual(expected.additions)
    ids.splice(0)
    expect(await commitLibraryRestore(plan, decisions)).toEqual(expected.entryIds)
  })

  it('requires the original restore preview as the commit credential', async () => {
    const plan = previewLibraryRestore({ entries: [], heads: [] }, await readRecipeLibrary())
    await expect(commitLibraryRestore(structuredClone(plan), {})).rejects.toThrow('重新预览')
    expect(await db.recipeLibraryImports.count()).toBe(0)
  })

  it('captures restore decisions before asynchronous storage and rejects changed retries', async () => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    const plan = previewLibraryRestore(backup, await readRecipeLibrary())
    const decisions: Record<string, 'accept' | 'keep'> = Object.fromEntries(
      plan.rows.map(row => [row.key, 'accept']),
    )
    const approved = { ...decisions }
    const pending = commitLibraryRestore(plan, decisions)
    for (const row of plan.rows) decisions[row.key] = 'keep'
    expect(await pending).toEqual(plan.entryIds)
    expect(await commitLibraryRestore(plan, approved)).toEqual(plan.entryIds)
    await expect(commitLibraryRestore(plan, decisions)).rejects.toThrow('已提交')
  })

  it('serializes restore retries against an import from the same catalog baseline', async () => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    await clear()
    const snapshot = await readRecipeLibrary()
    const restore = previewLibraryRestore(backup, snapshot)
    const parsed = parseRecipePackage(sample)
    assert.isDefined(parsed.package)
    const importing = previewRecipeImport(parsed.package, [], snapshot)
    const decisions = Object.fromEntries(restore.rows.map(row => [row.key, 'accept' as const]))
    const results = await Promise.allSettled([
      commitLibraryRestore(restore, decisions),
      commitLibraryRestore(restore, decisions),
      commitRecipeImport(importing, accept, false),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(2)
    const rejected = results.filter(result => result.status === 'rejected')
    expect(rejected).toHaveLength(1)
    const reason: unknown = rejected[0]?.reason
    expect(reason).toMatchObject({ message: '配方库已改变，请重新预览后再保存或恢复。' })
    expect(await db.recipeLibraryEntries.count()).toBe(2)
    expect(await db.recipeLibraryHeads.count()).toBe(2)
    expect(await db.recipeLibraryImports.count()).toBe(1)
  })

  it('rolls back a restore on a real duplicate-entry constraint failure', async () => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    await clear()
    const plan = previewLibraryRestore(backup, await readRecipeLibrary())
    const [entry] = backup.entries
    assert.isDefined(entry)
    // Fail inside the transaction after entries and heads were written, using IndexedDB's real unique constraint.
    const failure = vi
      .spyOn(db.recipeLibraryImports, 'add')
      .mockImplementationOnce(() => db.recipeLibraryEntries.add(entry))
    const decisions = Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const]))
    await expect(commitLibraryRestore(plan, decisions)).rejects.toMatchObject({
      name: 'ConstraintError',
    })
    expect(await readRecipeLibrary()).toMatchObject({ entries: [], heads: [], issues: [] })
    expect(await db.recipeLibraryImports.count()).toBe(0)
    failure.mockRestore()
    await expect(commitLibraryRestore(plan, decisions)).resolves.toEqual(plan.entryIds)
  })

  it('exports all history without derived fields and restores independently into an empty library', async () => {
    const [originalId] = await importSample()
    assert.isDefined(originalId)
    const changed = samplePackage()
    const recipe = changed.recipes.find(recipe => recipe.id === 'crush-ore')
    assert.isDefined(recipe)
    recipe.duration_seconds = 9
    await importSample(JSON.stringify(changed))
    const source = await readRecipeLibrary()
    const text = exportRecipeLibrary(source)
    expect(text).not.toContain('contentKey')
    expect(text).not.toContain('base_inputs')
    const restored = parseLibraryBackup(text)
    expect(restored.entries.map(entry => entry.contentKey)).toEqual(
      source.entries.map(entry => entry.contentKey),
    )
    expect(exportRecipeLibrary(restored)).toBe(text)
    await clear()
    const plan = previewLibraryRestore(restored, await readRecipeLibrary())
    const decisions = Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const]))
    await expect(
      commitLibraryRestore(
        plan,
        Object.fromEntries(plan.rows.map(row => [row.key, 'keep' as const])),
      ),
    ).rejects.toThrow('没有本机内容可保留')
    expect(await commitLibraryRestore(plan, decisions)).toHaveLength(3)
    expect(exportRecipeLibrary(await readRecipeLibrary())).toBe(text)
    expect((await db.recipeLibraryEntries.get(originalId))?.recipe.duration_seconds).toBe(2)
    expect(
      currentLibraryEntries(await readRecipeLibrary()).find(entry => entry.recipeId === 'crush-ore')
        ?.recipe.duration_seconds,
    ).toBe(9)
    expect(await commitLibraryRestore(plan, decisions)).toHaveLength(3)
  })

  it('preserves local-only entries and requires a choice when the backup active content differs', async () => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    const changed = samplePackage()
    const recipe = changed.recipes.find(recipe => recipe.id === 'crush-ore')
    assert.isDefined(recipe)
    recipe.duration_seconds = 9
    await importSample(JSON.stringify(changed))
    const another = samplePackage()
    another.source.id = 'other:recipes'
    await importSample(JSON.stringify(another))
    const before = await readRecipeLibrary()
    const plan = previewLibraryRestore(backup, before)
    expect(plan.additions).toEqual([])
    expect(plan.rows.find(row => row.incoming.recipeId === 'crush-ore')?.status).toBe('conflict')
    await expect(commitLibraryRestore(plan, {})).rejects.toThrow('请决定')
    await commitLibraryRestore(
      plan,
      Object.fromEntries(plan.rows.map(row => [row.key, 'keep' as const])),
    )
    expect(await readRecipeLibrary()).toEqual(before)
    const restoreOld = previewLibraryRestore(backup, await readRecipeLibrary())
    await commitLibraryRestore(
      restoreOld,
      Object.fromEntries(restoreOld.rows.map(row => [row.key, 'accept' as const])),
    )
    const current = currentLibraryEntries(await readRecipeLibrary())
    expect(current).toHaveLength(4)
    expect(
      current.find(
        entry => entry.sourceId === 'omniflow:examples' && entry.recipeId === 'crush-ore',
      )?.recipe.duration_seconds,
    ).toBe(2)
  })

  it('remaps conflicting record IDs while preserving source references', async () => {
    await importSample()
    const local = await readRecipeLibrary()
    const backup = parseLibraryBackup(exportRecipeLibrary(local))
    const [entry] = backup.entries
    assert.isDefined(entry)
    entry.sourceId = 'backup:other'
    const head = backup.heads.find(head => head.entryId === entry.id)
    assert.isDefined(head)
    head.key = JSON.stringify(['backup:other', entry.recipeId])
    const plan = previewLibraryRestore(backup, local)
    expect(plan.additions).toHaveLength(1)
    expect(plan.additions[0]?.id).not.toBe(entry.id)
    await commitLibraryRestore(
      plan,
      Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const])),
    )
    expect(currentLibraryEntries(await readRecipeLibrary())).toHaveLength(3)
  })

  it('rejects malformed identities, unknown fields, invalid units and missing fixed identities', async () => {
    await importSample()
    const backup = exportedBackup(await readRecipeLibrary())
    /**
     * Require backup parsing to reject a mutated entry, reference, or root record.
     * @param edit - Mutation applied to a clone of the valid backup.
     */
    const bad = (
      edit: (
        value: typeof backup,
        entry: PortableLibraryBackup['entries'][number],
        head: PortableLibraryBackup['heads'][number],
      ) => void,
    ) => {
      const value = structuredClone(backup)
      const [entry] = value.entries
      const [head] = value.heads
      assert.isDefined(entry)
      assert.isDefined(head)
      edit(value, entry, head)
      expect(() => parseLibraryBackup(JSON.stringify(value))).toThrow()
    }
    bad(value => {
      Object.assign(value, { schema_version: 2 })
    })
    bad(value => {
      Object.assign(value, { extra: true })
    })
    bad((value, entry) => {
      value.entries.push(entry)
    })
    bad((_value, _entry, head) => {
      head.entryId = 'missing'
    })
    bad((_value, _entry, head) => {
      head.key = 'wrong-source'
    })
    bad((_value, entry) => {
      Object.assign(entry.content.environment, { definitions: ['unknown-unit'] })
    })
    bad((_value, entry) => {
      const definition = entry.content.domain.definitions.d0
      assert.isDefined(definition)
      definition.duration_seconds = 0
    })
    bad((_value, entry) => {
      const definition = entry.content.domain.definitions.d0
      assert.isDefined(definition)
      const [input] = definition.inputs
      assert.isDefined(input)
      input.amount = -1
    })
    bad(value => {
      const entry = value.entries.find(entry => entry.recipeId === 'electric-smelting')
      assert.isDefined(entry)
      const template = entry.content.domain.recipes.template
      assert.isDefined(template)
      template.portIds.fixed = {}
    })
    expect(await db.recipeLibraryEntries.count()).toBe(2)
  })

  it('rejects stale previews and rolls back all restored data on a storage failure', async () => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    await clear()
    const stale = previewLibraryRestore(backup, await readRecipeLibrary())
    await importSample()
    await expect(
      commitLibraryRestore(
        stale,
        Object.fromEntries(stale.rows.map(row => [row.key, 'accept' as const])),
      ),
    ).rejects.toThrow('配方库已改变')
    await clear()
    const plan = previewLibraryRestore(backup, await readRecipeLibrary())
    const decisions = Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const]))
    const failure = vi
      .spyOn(db.recipeLibraryImports, 'add')
      .mockRejectedValueOnce(new Error('quota'))
    await expect(commitLibraryRestore(plan, decisions)).rejects.toThrow('quota')
    failure.mockRestore()
    expect(await readRecipeLibrary()).toMatchObject({ entries: [], heads: [], issues: [] })
    await expect(commitLibraryRestore(plan, decisions)).resolves.toHaveLength(2)
  })
})

it.each(['item:custom', 'item_custom'])(
  'validates unused category declarations in backup export and import: %s',
  async category => {
    const parsed = fixtureValue(parseRecipePackage(sample).package)
    const snapshot = {
      entries: previewRecipeImport(parsed, [], await readRecipeLibrary()).rows.map(
        row => row.candidate,
      ),
      heads: [] as { key: string; entryId: string }[],
    }
    snapshot.heads = snapshot.entries.map(entry => ({
      key: JSON.stringify([entry.sourceId, entry.recipeId]),
      entryId: entry.id,
    }))
    const declaration = {
      id: category,
      displayName: 'Retained',
      base_unit: 'g',
      themeColor: 'red',
      preferred_time_base: 'per_cycle' as const,
    }
    const backup = exportedBackup(snapshot)
    const [entry] = backup.entries
    assert.isDefined(entry)
    entry.content.registry.categories.push(declaration)
    fixtureValue(snapshot.entries[0]).registry.categories[category] = declaration
    if (category.includes(':')) {
      expect(() => parseLibraryBackup(JSON.stringify(backup))).toThrow(/category/)
      expect(() => exportRecipeLibrary(snapshot)).toThrow(/category/)
    } else {
      expect(
        fixtureValue(parseLibraryBackup(JSON.stringify(backup)).entries[0]).registry.categories[
          category
        ],
      ).toEqual(declaration)
      expect(
        fixtureValue(parseLibraryBackup(exportRecipeLibrary(snapshot)).entries[0]).registry
          .categories[category],
      ).toEqual(declaration)
    }
  },
)

it('isolates damaged inactive history while preserving healthy reads and backup recovery', async () => {
  await importSample()
  const healthy = await readRecipeLibrary()
  const backup = parseLibraryBackup(exportRecipeLibrary(healthy))
  const broken = {
    ...structuredClone(fixtureValue(healthy.entries[0])),
    id: 'damaged-history',
    recipe: null,
  }
  await db.recipeLibraryEntries.add(broken as never)
  const local = await readRecipeLibrary()
  expect(local.entries).toHaveLength(2)
  expect(local.issues).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: 'entry', key: 'damaged-history' })]),
  )
  expect(currentLibraryEntries(local)).toHaveLength(2)
  const plan = previewLibraryRestore(backup, local)
  await commitLibraryRestore(
    plan,
    Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const])),
  )
  expect(await db.recipeLibraryEntries.get(broken.id)).toEqual(broken)
})

it('explicitly repairs a dangling head without overwriting a damaged incoming ID', async () => {
  await importSample()
  const healthy = await readRecipeLibrary()
  const backup = parseLibraryBackup(exportRecipeLibrary(healthy))
  const entry = fixtureValue(healthy.entries[0])
  const broken = { ...entry, recipe: null }
  await db.recipeLibraryEntries.put(broken as never)
  const local = await readRecipeLibrary()
  expect(local.issues).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'head' })]))
  const plan = previewLibraryRestore(backup, local)
  const row = fixtureValue(plan.rows.find(item => item.incoming.recipeId === entry.recipeId))
  expect(row.status).toBe('repair')
  expect(row.incoming.id).not.toBe(entry.id)
  expect(row.existing).toBeUndefined()
  const decisions = Object.fromEntries(plan.rows.map(item => [item.key, 'accept' as const]))
  const failure = vi
    .spyOn(db.recipeLibraryImports, 'add')
    .mockRejectedValueOnce(new Error('repair quota'))
  await expect(commitLibraryRestore(plan, decisions)).rejects.toThrow('repair quota')
  failure.mockRestore()
  expect(await db.recipeLibraryEntries.count()).toBe(2)
  expect(await db.recipeLibraryEntries.get(entry.id)).toEqual(broken)
  expect(await db.recipeLibraryHeads.toArray()).toEqual(healthy.heads)
  await commitLibraryRestore(plan, decisions)
  expect(currentLibraryEntries(await readRecipeLibrary())).toHaveLength(2)
  expect(await db.recipeLibraryEntries.get(entry.id)).toEqual(broken)
  expect(await commitLibraryRestore(plan, decisions)).toEqual(plan.entryIds)
})

it('retains the latest quarantined history changes while restoring healthy content', async () => {
  await importSample()
  const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
  const broken = { ...fixtureValue(backup.entries[0]), id: 'broken', recipe: null, name: 'first' }
  await db.recipeLibraryEntries.add(broken as never)
  const plan = previewLibraryRestore(backup, await readRecipeLibrary())
  await db.recipeLibraryEntries.put({ ...broken, name: 'second' } as never)
  await expect(
    commitLibraryRestore(
      plan,
      Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const])),
    ),
  ).resolves.toEqual(plan.entryIds)
  expect((await db.recipeLibraryEntries.get('broken'))?.name).toBe('second')
})

it('exports an explicitly selected healthy subset while reporting orphan and damaged omissions', async () => {
  const { previewLibraryExport } = await import('./libraryBackup')
  await importSample()
  const healthy = await readRecipeLibrary()
  const orphan = fixtureValue(healthy.entries[0])
  await db.recipeLibraryHeads.delete(JSON.stringify([orphan.sourceId, orphan.recipeId]))
  const damaged = { ...fixtureValue(healthy.entries[1]), id: 'damaged-history', recipe: null }
  await db.recipeLibraryEntries.add(damaged as never)
  const local = await readRecipeLibrary()
  const selected = previewLibraryExport(local)
  expect(selected.orphanIds).toEqual([orphan.id])
  expect(selected.excluded).toEqual([expect.objectContaining({ kind: 'entry', key: damaged.id })])
  expect(selected.snapshot.entries).toHaveLength(1)
  const backup = parseLibraryBackup(exportRecipeLibrary(selected.snapshot))
  expect(fixtureValue(backup.entries[0]).id).toBe(fixtureValue(healthy.entries[1]).id)
  expect(await db.recipeLibraryEntries.count()).toBe(3)
  expect(await db.recipeLibraryHeads.count()).toBe(1)
})

it('uses actual occupied storage keys and rejects malformed numeric record identities', async () => {
  await importSample()
  const healthy = await readRecipeLibrary()
  const broken = { ...fixtureValue(healthy.entries[0]), id: 42 }
  await db.recipeLibraryEntries.add(broken as never)
  const read = await readRecipeLibrary()
  expect(read.issues).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: 'entry', key: '42' })]),
  )
  expect(read.storage.entryIds).toEqual(
    expect.arrayContaining(healthy.entries.map(entry => entry.id)),
  )
  expect(read.storage.entryIds).not.toContain('42')
  const backup = parseLibraryBackup(exportRecipeLibrary(healthy))
  const plan = previewLibraryRestore(backup, read)
  await commitLibraryRestore(
    plan,
    Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const])),
  )
  expect(await db.recipeLibraryEntries.get(42 as never)).toEqual(broken)
})

it.each([null, undefined, Number.NaN] as const)(
  'retains raw changes from %s when the record remains quarantined',
  async initial => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    const bad = {
      ...fixtureValue(backup.entries[0]),
      id: 'bad-raw',
      recipe: null,
      extra: [initial],
    }
    await db.recipeLibraryEntries.add(bad as never)
    const plan = previewLibraryRestore(backup, await readRecipeLibrary())
    await db.recipeLibraryEntries.put({
      ...bad,
      extra: [initial === null ? undefined : null],
    } as never)
    await expect(
      commitLibraryRestore(
        plan,
        Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const])),
      ),
    ).resolves.toEqual(plan.entryIds)
    expect(await db.recipeLibraryEntries.get('bad-raw')).toEqual({
      ...bad,
      extra: [initial === null ? undefined : null],
    })
  },
)

it.each(['becomes-healthy', 'healthy-changes', 'new-occupied-id', 'head-changes'] as const)(
  'rejects a restore after a relevant catalog change: %s',
  async change => {
    await importSample()
    const healthy = await readRecipeLibrary()
    const backup = parseLibraryBackup(exportRecipeLibrary(healthy))
    const bad = { ...fixtureValue(healthy.entries[0]), id: 'was-bad', recipe: null }
    await db.recipeLibraryEntries.add(bad as never)
    const plan = previewLibraryRestore(backup, await readRecipeLibrary())
    if (change === 'becomes-healthy')
      await db.recipeLibraryEntries.put({ ...fixtureValue(healthy.entries[0]), id: bad.id })
    if (change === 'healthy-changes')
      await db.recipeLibraryEntries.put({
        ...fixtureValue(healthy.entries[0]),
        name: 'Updated healthy name',
      })
    if (change === 'new-occupied-id')
      await db.recipeLibraryEntries.add({ ...bad, id: 'new-bad' } as never)
    if (change === 'head-changes')
      await db.recipeLibraryHeads.put({ ...fixtureValue(healthy.heads[0]), entryId: 'missing' })
    const before = {
      entries: await db.recipeLibraryEntries.toArray(),
      heads: await db.recipeLibraryHeads.toArray(),
    }
    await expect(
      commitLibraryRestore(
        plan,
        Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const])),
      ),
    ).rejects.toThrow('配方库已改变')
    expect({
      entries: await db.recipeLibraryEntries.toArray(),
      heads: await db.recipeLibraryHeads.toArray(),
    }).toEqual(before)
  },
)

it.each(['date', 'cycle', 'array-extra', 'map', 'set', 'typed-array', 'blob'] as const)(
  'restores beside quarantined %s data and retains its latest value',
  async type => {
    await importSample()
    const backup = parseLibraryBackup(exportRecipeLibrary(await readRecipeLibrary()))
    /**
     * Build unportable metadata to test that backup validation rejects it.
     * @param version - Value used to initialize the selected metadata case.
     * @returns An invalid metadata fixture for the selected case.
     */
    const extra = (version: number): unknown => {
      if (type === 'date') return new Date(version)
      if (type === 'cycle') {
        const value: { version: number; self?: unknown } = { version }
        value.self = value
        return value
      }
      if (type === 'array-extra') return Object.assign([1], { marker: version })
      if (type === 'map') return new Map([['marker', version]])
      if (type === 'set') return new Set([version])
      if (type === 'typed-array') return new Uint8Array([version])
      return new Blob([String(version)])
    }
    const bad = {
      ...fixtureValue(backup.entries[0]),
      id: 'quarantined',
      recipe: null,
      extra: extra(1),
    }
    await db.recipeLibraryEntries.add(bad as never)
    const plan = previewLibraryRestore(backup, await readRecipeLibrary())
    const latest = { ...bad, extra: extra(2) }
    await db.recipeLibraryEntries.put(latest as never)
    const decisions = Object.fromEntries(plan.rows.map(row => [row.key, 'accept' as const]))
    await commitLibraryRestore(plan, decisions)
    const retained = await db.recipeLibraryEntries.get(bad.id)
    expect(retained).toEqual(latest)
    if (type === 'blob')
      expect(await (retained as unknown as { extra: Blob }).extra.text()).toBe('2')
    expect(currentLibraryEntries(await readRecipeLibrary())).toHaveLength(2)
    await expect(commitLibraryRestore(plan, decisions)).resolves.toEqual(plan.entryIds)
  },
)
