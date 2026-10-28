import { z } from 'zod'
import { db } from '@/common/db/omniflowDb'
import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import { generateId } from '@/common/utils/id'
import { assertLibraryBaseline, canonicalLibraryContent, libraryEntryContentKey, librarySnapshotBaseline, orphanedLibraryEntries, validateLibraryEntry, type RecipeLibrarySnapshot, type InspectedRecipeLibrarySnapshot } from './library'
import { decodeLibraryRecipeContent, encodeLibraryRecipeContent, libraryEntryMetadataSchema, libraryRecipeContentSchema } from './libraryRecipeContent'

/** Bound backup parsing before reconstructing templates and running dependency checks. */
export const LIBRARY_BACKUP_LIMITS = { bytes: 50 * 1024 * 1024, entries: 10000 } as const
const identity = z.string().min(1).max(512).refine(value => value.trim() === value)
const entrySchema = libraryEntryMetadataSchema.extend({ content: libraryRecipeContentSchema }).strict()
const backupSchema = z.object({
  format: z.literal('omniflow.recipe-library-backup'), schema_version: z.literal(1),
  entries: z.array(entrySchema).max(LIBRARY_BACKUP_LIMITS.entries),
  heads: z.array(z.object({ key: z.string(), entryId: identity }).strict()).max(LIBRARY_BACKUP_LIMITS.entries),
}).strict()

/** One source recipe whose active content is reviewed before a merge. */
interface LibraryRestoreRow {
  key: string
  incoming: RecipeLibraryEntry
  existing?: RecipeLibraryEntry
  status: 'new' | 'reuse' | 'conflict' | 'repair'
}
/** Detached restore merge, retaining local records and every backed-up historical entry. */
export interface LibraryRestorePreview {
  id: string
  baseline: string
  additions: RecipeLibraryEntry[]
  rows: LibraryRestoreRow[]
  entryIds: string[]
}
/** Select the active content without deleting either immutable record. */
export type LibraryRestoreDecision = 'accept' | 'keep'

const keyOf = (entry: RecipeLibraryEntry) => JSON.stringify([entry.sourceId, entry.recipeId])
/** Verify every head points to exactly one record of its stated source recipe.
 * @param snapshot - Complete backup or local catalog.
 */
function validateReferences(snapshot: RecipeLibrarySnapshot): void {
  const entries = new Map(snapshot.entries.map(entry => [entry.id, entry]))
  if (entries.size !== snapshot.entries.length) throw new Error('备份包含重复库记录身份。')
  const keys = new Set<string>()
  for (const head of snapshot.heads) {
    const entry = entries.get(head.entryId)
    if (!entry || head.key !== keyOf(entry)) throw new Error(`库引用无效：${head.key}`)
    if (keys.has(head.key)) throw new Error(`库来源键重复：${head.key}`)
    keys.add(head.key)
  }
  for (const entry of snapshot.entries) if (!keys.has(keyOf(entry))) throw new Error(`库记录没有当前内容引用：${entry.name}`)
}

/** Export complete library history using the same compact recipe codec as canvas saves.
 * The file contains recipe content only; a synthetic node is an internal codec adapter.
 * @param snapshot - Consistent database snapshot.
 * @returns Validated portable JSON; acknowledgement logs and derived comparison keys are omitted.
 */
export function exportRecipeLibrary(snapshot: RecipeLibrarySnapshot): string {
  validateReferences(snapshot)
  const entries = snapshot.entries.map(entry => {
    return { id: entry.id, sourceId: entry.sourceId, sourceVersion: entry.sourceVersion, sourceName: entry.sourceName,
      recipeId: entry.recipeId, name: entry.name, tags: entry.tags, createdAt: entry.createdAt,
      content: encodeLibraryRecipeContent(entry) }
  })
  const text = JSON.stringify({ format: 'omniflow.recipe-library-backup', schema_version: 1, entries, heads: snapshot.heads }, null, 2)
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
  if (new TextEncoder().encode(text).byteLength > LIBRARY_BACKUP_LIMITS.bytes) throw new Error('配方库备份超过 50 MiB 限制。')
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
export function previewLibraryRestore(incoming: RecipeLibrarySnapshot, current: InspectedRecipeLibrarySnapshot): LibraryRestorePreview {
  validateReferences(incoming)
  const available = [...current.entries]
  const ids = new Set(current.storage.entryIds)
  const mapping = new Map<string, RecipeLibraryEntry>()
  const additions: RecipeLibraryEntry[] = []
  for (const entry of incoming.entries) {
    let resolved = available.find(existing => keyOf(existing) === keyOf(entry) && existing.contentKey === entry.contentKey)
    if (!resolved) {
      let id = entry.id
      while (ids.has(id)) id = generateId()
      resolved = structuredClone({ ...entry, id })
      available.push(resolved); additions.push(resolved); ids.add(id)
    }
    mapping.set(entry.id, resolved)
  }
  const heads = new Map(current.heads.map(head => [head.key, head.entryId]))
  return { id: generateId(), baseline: librarySnapshotBaseline(current), additions,
    entryIds: [...new Set([...mapping.values()].map(entry => entry.id))],
    rows: incoming.heads.map(head => {
      const incoming = mapping.get(head.entryId)!
      const existing = current.entries.find(entry => entry.id === heads.get(head.key))
      return { key: head.key, incoming, existing, status: !existing ? current.storage.sourceKeys.includes(head.key) ? 'repair' : 'new' : existing.contentKey === incoming.contentKey ? 'reuse' : 'conflict' }
    }),
  }
}

/** Merge reviewed backup content atomically, preserving local-only and prior records.
 * @param inputPreview - Detached validated restore plan.
 * @param inputDecisions - Active-content choice for every backed-up source recipe.
 * @returns Restored record IDs, reused on an identical retry.
 */
export async function commitLibraryRestore(inputPreview: LibraryRestorePreview, inputDecisions: Record<string, LibraryRestoreDecision>): Promise<string[]> {
  // Capture before validation and asynchronous storage so acknowledgement and writes use one plan.
  const { preview, decisions } = structuredClone({ preview: inputPreview, decisions: inputDecisions })
  preview.additions = preview.additions.map(entry => validateLibraryEntry(entry))
  const additions = new Map(preview.additions.map(entry => [entry.id, entry]))
  const keys = new Set<string>(), ids = new Set(preview.entryIds)
  if (additions.size !== preview.additions.length || ids.size !== preview.entryIds.length) throw new Error('恢复计划包含重复身份，请重新预览。')
  for (const row of preview.rows) {
    row.incoming = validateLibraryEntry(row.incoming)
    if (row.existing) row.existing = validateLibraryEntry(row.existing)
    if (keys.has(row.key) || row.key !== keyOf(row.incoming) || (row.existing && row.key !== keyOf(row.existing)) || !ids.has(row.incoming.id)) throw new Error('恢复引用不一致，请重新预览。')
    keys.add(row.key)
    const addition = additions.get(row.incoming.id)
    if (addition && canonicalLibraryContent(addition) !== canonicalLibraryContent(row.incoming)) throw new Error('恢复内容引用不一致，请重新预览。')
    if (decisions[row.key] !== 'accept' && decisions[row.key] !== 'keep') throw new Error(`请决定如何恢复配方 ${row.incoming.name}。`)
    if (decisions[row.key] === 'keep' && !row.existing) throw new Error(`配方 ${row.incoming.name} 没有本机内容可保留。`)
  }
  for (const entry of preview.additions) if (!ids.has(entry.id) || !keys.has(keyOf(entry))) throw new Error('恢复历史引用不一致，请重新预览。')
  const planKey = canonicalLibraryContent({ kind: 'library-restore', preview, decisions })
  return db.transaction('rw', db.recipeLibraryEntries, db.recipeLibraryHeads, db.recipeLibraryImports, async () => {
    const previous = await db.recipeLibraryImports.get(preview.id)
    if (previous) {
      if (previous.planKey !== planKey) throw new Error('该预览已提交，选择改变后需要重新预览。')
      return previous.entryIds
    }
    const current = await assertLibraryBaseline(preview.baseline)
    const available = new Map(current.entries.map(entry => [entry.id, entry]))
    const heads = new Map(current.heads.map(head => [head.key, head.entryId]))
    for (const entry of preview.additions) {
      if (available.has(entry.id)) throw new Error('恢复记录身份冲突，请重新预览。')
      available.set(entry.id, entry)
    }
    for (const id of preview.entryIds) if (!available.has(id) || !keys.has(keyOf(available.get(id)!))) throw new Error('恢复历史引用不一致，请重新预览。')
    for (const row of preview.rows) {
      const incomingMatches = canonicalLibraryContent(available.get(row.incoming.id)) === canonicalLibraryContent(row.incoming)
      const existingMatches = !row.existing || canonicalLibraryContent(available.get(row.existing.id)) === canonicalLibraryContent(row.existing)
      if (!incomingMatches || !existingMatches) throw new Error('恢复引用内容不一致，请重新预览。')
      if (heads.get(row.key) !== row.existing?.id) throw new Error('恢复当前引用不一致，请重新预览。')
    }
    await db.recipeLibraryEntries.bulkAdd(preview.additions)
    for (const row of preview.rows) await db.recipeLibraryHeads.put({ key: row.key, entryId: decisions[row.key] === 'keep' ? row.existing!.id : row.incoming.id })
    await db.recipeLibraryImports.add({ id: preview.id, planKey, entryIds: preview.entryIds, importedAt: new Date().toISOString() })
    return preview.entryIds
  })
}
