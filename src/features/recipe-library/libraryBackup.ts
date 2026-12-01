import { z } from 'zod'
import { db } from '@/common/db/omniflowDb'
import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import { generateId } from '@/common/utils/id'
import {
  assertLibraryBaseline,
  canonicalLibraryContent,
  libraryEntryContentKey,
  librarySnapshotBaseline,
  orphanedLibraryEntries,
  type RecipeLibrarySnapshot,
  type InspectedRecipeLibrarySnapshot,
} from './library'
import {
  decodeLibraryRecipeContent,
  encodeLibraryRecipeContent,
  libraryEntryMetadataSchema,
  libraryRecipeContentSchema,
} from './libraryRecipeContent'

/** Bound backup parsing before reconstructing templates and running dependency checks. */
export const LIBRARY_BACKUP_LIMITS = { bytes: 50 * 1024 * 1024, entries: 10000 } as const
const identity = z
  .string()
  .min(1)
  .max(512)
  .refine(value => value.trim() === value)
const entrySchema = libraryEntryMetadataSchema
  .extend({ content: libraryRecipeContentSchema })
  .strict()
const backupSchema = z
  .object({
    format: z.literal('omniflow.recipe-library-backup'),
    schema_version: z.literal(1),
    entries: z.array(entrySchema).max(LIBRARY_BACKUP_LIMITS.entries),
    heads: z
      .array(z.object({ key: z.string(), entryId: identity }).strict())
      .max(LIBRARY_BACKUP_LIMITS.entries),
  })
  .strict()

/** One source recipe whose active content is reviewed before a merge. */
interface LibraryRestoreRow {
  key: string
  incoming: RecipeLibraryEntry
  existing?: RecipeLibraryEntry
  status: 'new' | 'reuse' | 'conflict' | 'repair'
}
/** Display view and in-memory restore credential; retain this object to submit or retry. */
export interface LibraryRestorePreview {
  id: string
  baseline: string
  additions: RecipeLibraryEntry[]
  rows: LibraryRestoreRow[]
  entryIds: string[]
}
// Restore owns its plan independently of import; the UI only holds a detached display view.
const restorePlans = new WeakMap<LibraryRestorePreview, LibraryRestorePreview>()

/** Select the active content without deleting either immutable record. */
export type LibraryRestoreDecision = 'accept' | 'keep'

/**
 * Identify the source recipe independently of its library revision.
 * @param entry - Library revision record.
 * @returns A serialized source and recipe ID pair.
 */
const keyOf = (entry: RecipeLibraryEntry) => JSON.stringify([entry.sourceId, entry.recipeId])

/** Resolve a head against the original or remapped records for its source recipe.
 * @param head - Source key and backup record identity.
 * @param entries - Records indexed by their identity in the backup.
 * @returns The matching record for this source recipe.
 */
function referencedEntry(
  head: RecipeLibrarySnapshot['heads'][number],
  entries: ReadonlyMap<string, RecipeLibraryEntry>,
): RecipeLibraryEntry {
  const entry = entries.get(head.entryId)
  if (!entry || head.key !== keyOf(entry)) throw new Error(`库引用无效：${head.key}`)
  return entry
}
/** Verify every head points to exactly one record of its stated source recipe.
 * @param snapshot - Complete backup or local catalog.
 */
function validateReferences(snapshot: RecipeLibrarySnapshot): void {
  const entries = new Map(snapshot.entries.map(entry => [entry.id, entry]))
  if (entries.size !== snapshot.entries.length) throw new Error('备份包含重复库记录身份。')
  const keys = new Set<string>()
  for (const head of snapshot.heads) {
    referencedEntry(head, entries)
    if (keys.has(head.key)) throw new Error(`库来源键重复：${head.key}`)
    keys.add(head.key)
  }
  for (const entry of snapshot.entries)
    if (!keys.has(keyOf(entry))) throw new Error(`库记录没有当前内容引用：${entry.name}`)
}

/** Export complete library history using the same compact recipe codec as canvas saves.
 * The file contains recipe content only; a synthetic node is an internal codec adapter.
 * @param snapshot - Consistent database snapshot.
 * @returns Validated portable JSON; acknowledgement logs and derived comparison keys are omitted.
 */
export function exportRecipeLibrary(snapshot: RecipeLibrarySnapshot): string {
  validateReferences(snapshot)
  const entries = snapshot.entries.map(entry => {
    return {
      id: entry.id,
      sourceId: entry.sourceId,
      sourceVersion: entry.sourceVersion,
      sourceName: entry.sourceName,
      recipeId: entry.recipeId,
      name: entry.name,
      tags: entry.tags,
      createdAt: entry.createdAt,
      content: encodeLibraryRecipeContent(entry),
    }
  })
  const text = JSON.stringify(
    { format: 'omniflow.recipe-library-backup', schema_version: 1, entries, heads: snapshot.heads },
    null,
    2,
  )
  // Never produce a backup that this version cannot restore.
  parseLibraryBackup(text)
  return text
}

/** Select only complete healthy source histories for an explicitly reviewed partial backup.
 * @param snapshot - Inspected local catalog.
 * @returns Portable subset and exact omissions; no local data or active choice is changed.
 */
export function previewLibraryExport(snapshot: InspectedRecipeLibrarySnapshot) {
  const orphanIds = new Set(orphanedLibraryEntries(snapshot).map(entry => entry.id))
  const entries = snapshot.entries.filter(entry => !orphanIds.has(entry.id))
  const excluded = snapshot.issues.filter(issue => issue.kind === 'entry' || issue.kind === 'head')
  return { snapshot: { entries, heads: snapshot.heads }, excluded, orphanIds: [...orphanIds] }
}

/** Validate an entire backup before allowing any restore preview or write.
 * @param text - Untrusted UTF-8 JSON, retained in the UI on failure.
 * @returns Reconstructed templates with recomputed comparison keys.
 */
export function parseLibraryBackup(text: string): RecipeLibrarySnapshot {
  if (new TextEncoder().encode(text).byteLength > LIBRARY_BACKUP_LIMITS.bytes)
    throw new Error('配方库备份超过 50 MiB 限制。')
  const parsed = backupSchema.parse(JSON.parse(text))
  const entries = parsed.entries.map(({ content, ...metadata }): RecipeLibraryEntry => {
    const entry = { ...metadata, ...decodeLibraryRecipeContent(content) }
    return { ...entry, contentKey: libraryEntryContentKey(entry) }
  })
  const snapshot = { entries, heads: parsed.heads }
  validateReferences(snapshot)
  return snapshot
}

/** Plan a non-destructive merge, reusing matching content and remapping ID collisions.
 * @param incoming - Validated backup snapshot.
 * @param current - Consistent current library snapshot.
 * @returns All additions and explicit choices for active source content.
 */
export function previewLibraryRestore(
  incoming: RecipeLibrarySnapshot,
  current: InspectedRecipeLibrarySnapshot,
): LibraryRestorePreview {
  validateReferences(incoming)
  const available = [...current.entries]
  const ids = new Set(current.storage.entryIds)
  const mapping = new Map<string, RecipeLibraryEntry>()
  const additions: RecipeLibraryEntry[] = []
  for (const entry of incoming.entries) {
    let resolved = available.find(
      existing => keyOf(existing) === keyOf(entry) && existing.contentKey === entry.contentKey,
    )
    if (!resolved) {
      let id = entry.id
      while (ids.has(id)) id = generateId()
      resolved = structuredClone({ ...entry, id })
      available.push(resolved)
      additions.push(resolved)
      ids.add(id)
    }
    mapping.set(entry.id, resolved)
  }
  const heads = new Map(current.heads.map(head => [head.key, head.entryId]))
  const preview: LibraryRestorePreview = {
    id: generateId(),
    baseline: librarySnapshotBaseline(current),
    additions,
    entryIds: [...new Set([...mapping.values()].map(entry => entry.id))],
    rows: incoming.heads.map(head => {
      const incoming = referencedEntry(head, mapping)
      const existing = current.entries.find(entry => entry.id === heads.get(head.key))
      return {
        key: head.key,
        incoming,
        existing,
        status: !existing
          ? current.storage.sourceKeys.includes(head.key)
            ? 'repair'
            : 'new'
          : existing.contentKey === incoming.contentKey
            ? 'reuse'
            : 'conflict',
      }
    }),
  }
  restorePlans.set(preview, structuredClone(preview))
  return preview
}

/** Merge reviewed backup content atomically, preserving local-only and prior records.
 * @param inputPreview - Original view returned by this module; copies must be previewed again.
 * @param inputDecisions - Active-content choice for every backed-up source recipe.
 * @returns Restored record IDs, reused on an identical retry.
 */
export async function commitLibraryRestore(
  inputPreview: LibraryRestorePreview,
  inputDecisions: Record<string, LibraryRestoreDecision>,
): Promise<string[]> {
  const preview = restorePlans.get(inputPreview)
  if (!preview) throw new Error('恢复预览已失效，请重新预览。')
  const decisions = { ...inputDecisions }
  const heads = preview.rows.map(row => {
    const decision = decisions[row.key]
    if (decision === 'accept') return { key: row.key, entryId: row.incoming.id }
    if (decision !== 'keep') throw new Error(`请决定如何恢复配方 ${row.incoming.name}。`)
    if (!row.existing) throw new Error(`配方 ${row.incoming.name} 没有本机内容可保留。`)
    return { key: row.key, entryId: row.existing.id }
  })
  const planKey = canonicalLibraryContent({ kind: 'library-restore', preview, decisions })
  return db.transaction(
    'rw',
    db.recipeLibraryEntries,
    db.recipeLibraryHeads,
    db.recipeLibraryImports,
    async () => {
      const previous = await db.recipeLibraryImports.get(preview.id)
      if (previous) {
        if (previous.planKey !== planKey) throw new Error('该预览已提交，选择改变后需要重新预览。')
        return previous.entryIds
      }
      await assertLibraryBaseline(preview.baseline)
      await db.recipeLibraryEntries.bulkAdd(preview.additions)
      await db.recipeLibraryHeads.bulkPut(heads)
      await db.recipeLibraryImports.add({
        id: preview.id,
        planKey,
        entryIds: preview.entryIds,
        importedAt: new Date().toISOString(),
      })
      return [...preview.entryIds]
    },
  )
}
