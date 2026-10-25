import { z } from 'zod'
import { db } from '@/common/db/omniflowDb'
import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import { generateId } from '@/common/utils/id'
import { readCanvasDocument } from '@/features/file-io/canvasDocument'
import { CANVAS_DOCUMENT_VERSION, PersistedDocumentSchema } from '@/features/file-io/compactDocument'
import { canonicalLibraryContent, libraryEntryContentKey, type RecipeLibrarySnapshot } from './library'
import { encodeLibraryRecipeContent } from './libraryRecipeContent'

/** Bound backup parsing before reconstructing templates and running dependency checks. */
export const LIBRARY_BACKUP_LIMITS = { bytes: 50 * 1024 * 1024, entries: 10000 } as const
const identity = z.string().min(1).max(512).refine(value => value.trim() === value)
const contentSchema = PersistedDocumentSchema.pick({ environment: true, registry: true, domain: true })
const entrySchema = z.object({
  id: identity, sourceId: identity, sourceVersion: identity.optional(), sourceName: z.string().optional(),
  recipeId: identity, name: z.string(), tags: z.array(z.string()), createdAt: z.string().datetime(), content: contentSchema,
}).strict()
const backupSchema = z.object({
  format: z.literal('omniflow.recipe-library-backup'), schema_version: z.literal(1),
  entries: z.array(entrySchema).max(LIBRARY_BACKUP_LIMITS.entries),
  heads: z.array(z.object({ key: z.string(), entryId: identity }).strict()).max(LIBRARY_BACKUP_LIMITS.entries),
}).strict()

/** One source recipe whose active content is reviewed before a merge. */
export interface LibraryRestoreRow {
  key: string
  incoming: RecipeLibraryEntry
  existing?: RecipeLibraryEntry
  status: 'new' | 'reuse' | 'conflict'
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
const snapshotKey = (snapshot: RecipeLibrarySnapshot) => canonicalLibraryContent({
  entries: [...snapshot.entries].sort((a, b) => a.id.localeCompare(b.id)).map(entry => ({ ...entry, contentKey: libraryEntryContentKey(entry) })),
  heads: [...snapshot.heads].sort((a, b) => a.key.localeCompare(b.key)),
})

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

/** Validate an entire backup before allowing any restore preview or write.
 * @param text - Untrusted UTF-8 JSON, retained in the UI on failure.
 * @returns Reconstructed templates with recomputed comparison keys.
 */
export function parseLibraryBackup(text: string): RecipeLibrarySnapshot {
  if (new TextEncoder().encode(text).byteLength > LIBRARY_BACKUP_LIMITS.bytes) throw new Error('配方库备份超过 50 MiB 限制。')
  const parsed = backupSchema.parse(JSON.parse(text))
  const entries = parsed.entries.map(({ content, ...metadata }): RecipeLibraryEntry => {
    // The canvas codec also supports unfinished editor drafts. Library templates
    // obey the stronger package contract, checked before normalization can fill defaults.
    for (const definition of Object.values(content.domain.definitions)) {
      if (definition.duration_seconds <= 0) throw new Error(`${metadata.name}: 配方周期必须大于零。`)
      if (!definition.outputs.length) throw new Error(`${metadata.name}: 配方至少需要一个产出。`)
      if ([...definition.inputs, ...definition.outputs].some(port => port.amount <= 0)) throw new Error(`${metadata.name}: 基础投入产出数量必须大于零。`)
    }
    const document = readCanvasDocument({ version: CANVAS_DOCUMENT_VERSION, ...content,
      networkConfiguration: { version: 1, ports: {}, machines: {} },
      ui: { nodes: [{ id: 'template', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }], edges: [], groups: [] },
    }).document
    const entry = { ...metadata, recipe: document.domain.recipes.template, environment: document.environment, registry: document.registry }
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
export function previewLibraryRestore(incoming: RecipeLibrarySnapshot, current: RecipeLibrarySnapshot): LibraryRestorePreview {
  validateReferences(incoming); validateReferences(current)
  const available = [...current.entries]
  const ids = new Set(available.map(entry => entry.id))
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
  return { id: generateId(), baseline: snapshotKey(current), additions,
    entryIds: [...new Set([...mapping.values()].map(entry => entry.id))],
    rows: incoming.heads.map(head => {
      const incoming = mapping.get(head.entryId)!
      const existing = current.entries.find(entry => entry.id === heads.get(head.key))
      return { key: head.key, incoming, existing, status: !existing ? 'new' : existing.contentKey === incoming.contentKey ? 'reuse' : 'conflict' }
    }),
  }
}

/** Merge reviewed backup content atomically, preserving local-only and prior records.
 * @param preview - Detached validated restore plan.
 * @param decisions - Active-content choice for every backed-up source recipe.
 * @returns Restored record IDs, reused on an identical retry.
 */
export async function commitLibraryRestore(preview: LibraryRestorePreview, decisions: Record<string, LibraryRestoreDecision>): Promise<string[]> {
  for (const row of preview.rows) {
    if (decisions[row.key] !== 'accept' && decisions[row.key] !== 'keep') throw new Error(`请决定如何恢复配方 ${row.incoming.name}。`)
    if (decisions[row.key] === 'keep' && !row.existing) throw new Error(`配方 ${row.incoming.name} 没有本机内容可保留。`)
  }
  const planKey = canonicalLibraryContent({ kind: 'library-restore', preview, decisions })
  return db.transaction('rw', db.recipeLibraryEntries, db.recipeLibraryHeads, db.recipeLibraryImports, async () => {
    const previous = await db.recipeLibraryImports.get(preview.id)
    if (previous) {
      if (previous.planKey !== planKey) throw new Error('该预览已提交，选择改变后需要重新预览。')
      return previous.entryIds
    }
    const current = { entries: await db.recipeLibraryEntries.toArray(), heads: await db.recipeLibraryHeads.toArray() }
    if (snapshotKey(current) !== preview.baseline) throw new Error('配方库已改变，请重新预览后再恢复。')
    await db.recipeLibraryEntries.bulkAdd(preview.additions)
    for (const row of preview.rows) await db.recipeLibraryHeads.put({ key: row.key, entryId: decisions[row.key] === 'keep' ? row.existing!.id : row.incoming.id })
    await db.recipeLibraryImports.add({ id: preview.id, planKey, entryIds: preview.entryIds, importedAt: new Date().toISOString() })
    return preview.entryIds
  })
}
