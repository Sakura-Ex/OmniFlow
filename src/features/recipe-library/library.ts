import { validateResourceRegistryIdentity } from '@/common/utils/resourceId'
import { validateRecipeResourceCategories } from '@/common/utils/recipeResources'
import { validateModifierInstances } from '@/features/modifier/modifier.validation'
import { db } from '@/common/db/omniflowDb'
import type { RecipeLibraryEntry, RecipeLibraryHead } from '@/common/types/recipeLibrary'
import { generateId } from '@/common/utils/id'
import { errorMessage } from '@/common/utils/errorMessage'
import type { ParsedRecipePackage, RecipeImportIssue } from './recipePackage'
import { recipeLibraryDependencies } from './libraryDependencies'
import {
  decodeLibraryRecipeContent,
  encodeLibraryRecipeContent,
  libraryEntryMetadataSchema,
  storedLibraryEntrySchema,
} from './libraryRecipeContent'
import { z } from 'zod'

/** Portable recipe history and active references, independent of local storage. */
export interface RecipeLibrarySnapshot {
  entries: RecipeLibraryEntry[]
  heads: RecipeLibraryHead[]
}

/** Inspected local catalog, including damaged rows and their occupied identities. */
export interface InspectedRecipeLibrarySnapshot extends RecipeLibrarySnapshot {
  issues: RecipeLibraryIssue[]
  storage: { entryIds: string[]; sourceKeys: string[] }
}

/** A retained record that cannot currently be used, or a healthy orphan requiring a choice. */
interface RecipeLibraryIssue {
  kind: 'entry' | 'head' | 'orphan'
  key: string
  message: string
}

/** One validated source item and its relationship to the local catalog. */
interface RecipeImportRow {
  recipeId: string
  candidate: RecipeLibraryEntry
  existing?: RecipeLibraryEntry
  reusable?: RecipeLibraryEntry
  status: 'new' | 'reuse' | 'conflict' | 'repair'
}

/** Display view and in-memory commit credential; retain this object to submit or retry. */
export interface RecipeImportPreview {
  id: string
  baseline: string
  rows: RecipeImportRow[]
  issues: RecipeImportIssue[]
}

// Only this module owns the write plan. The detached view cannot change a pending or future commit.
const importPlans = new WeakMap<RecipeImportPreview, RecipeImportPreview>()

/** Keep an owned snapshot while returning the display view as its commit credential.
 * @param preview - Plan constructed from parsed input and an inspected catalog.
 * @returns The original view, associated with its private write plan until collected.
 */
function captureImportPreview<T extends RecipeImportPreview>(preview: T): T {
  importPlans.set(preview, structuredClone(preview))
  return preview
}

/** Explicit per-item decision; conflict replacement preserves the old immutable entry. */
export type RecipeImportDecision = 'accept' | 'keep' | 'exclude'

/** Stable content comparison without object-key-order or hash collisions.
 * @param value - JSON-compatible content.
 * @returns Canonical comparison string.
 */
export function canonicalLibraryContent(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalLibraryContent).join(',')}]`
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalLibraryContent(item)}`)
      .join(',')}}`
  // JSON.stringify returns undefined for a top-level undefined, symbol or ordinary function.
  const stringify: (input: unknown) => string | undefined = JSON.stringify
  return stringify(value) ?? 'null'
}

/**
 * Build an unambiguous key for a recipe within its source.
 * @param sourceId - Catalog source ID.
 * @param recipeId - Recipe ID within the source.
 * @returns A serialized source and recipe ID pair.
 */
const sourceKey = (sourceId: string, recipeId: string) => JSON.stringify([sourceId, recipeId])

/** Capture every validated record and reference used by a write, plus occupied identities.
 * Damaged payloads are never overwritten: changes that remain isolated do not invalidate a plan.
 * @param snapshot - Inspected catalog, including the physical identities of quarantined rows.
 * @returns Stable optimistic-concurrency baseline without evaluating damaged payloads.
 */
export function librarySnapshotBaseline(snapshot: InspectedRecipeLibrarySnapshot): string {
  return canonicalLibraryContent({
    entries: [...snapshot.entries].sort((a, b) => a.id.localeCompare(b.id)),
    heads: [...snapshot.heads].sort((a, b) => a.key.localeCompare(b.key)),
    entryIds: [...snapshot.storage.entryIds].sort(),
    sourceKeys: [...snapshot.storage.sourceKeys].sort(),
  })
}

const headSchema = z.object({ key: z.string(), entryId: z.string().min(1) }).strict()
/** Raw stored row paired with its actual IndexedDB primary key. */
type StoredRow = { key: unknown; value: unknown }

/** Capture actual primary keys along with raw values inside the caller's transaction.
 * IndexedDB owns inline id/key consistency; raw keys also locate malformed rows.
 * @returns Both raw tables in primary-key order.
 */
async function readRawLibrary() {
  const entries: StoredRow[] = [],
    heads: StoredRow[] = []
  await db.recipeLibraryEntries.each((value, cursor) => {
    entries.push({ key: cursor.primaryKey, value })
  })
  await db.recipeLibraryHeads.each((value, cursor) => {
    heads.push({ key: cursor.primaryKey, value })
  })
  return { entries, heads }
}

/** Reject changes to any healthy record or occupied identity used by the plan.
 * @param baseline - Reviewed semantic catalog baseline.
 * @returns The healthy snapshot already read for the baseline check.
 */
export async function assertLibraryBaseline(
  baseline: string,
): Promise<InspectedRecipeLibrarySnapshot> {
  const snapshot = await readRecipeLibrary()
  if (librarySnapshotBaseline(snapshot) !== baseline)
    throw new Error('配方库已改变，请重新预览后再保存或恢复。')
  return snapshot
}

/** Compare library meaning using only the definitions needed by the template.
 * @param entry - Recipe content and its source environment.
 * @returns Canonical content, independent of library record identity.
 */
export function libraryEntryContentKey(
  entry: Pick<RecipeLibraryEntry, 'name' | 'tags' | 'recipe' | 'environment' | 'registry'>,
): string {
  validateResourceRegistryIdentity(entry.registry)
  validateRecipeResourceCategories(entry.recipe, 'library.recipe')
  validateModifierInstances(entry.recipe.active_modifiers ?? [])
  const required = recipeLibraryDependencies(entry.recipe, entry.environment, entry.registry)
  return canonicalLibraryContent({
    name: entry.name,
    tags: entry.tags,
    content: encodeLibraryRecipeContent({ recipe: entry.recipe, ...required }),
  })
}

/** Validate persisted content and rebuild its derived comparison key, including legacy keys.
 * @param value - Untrusted stored library entry.
 * @returns Validated entry with its authoritative comparison key.
 */
function decodeStoredLibraryEntry(value: unknown): RecipeLibraryEntry {
  const parsed = storedLibraryEntrySchema.parse(value)
  decodeLibraryRecipeContent(encodeLibraryRecipeContent(parsed))
  const contentKey = libraryEntryContentKey(parsed)
  return { ...parsed, contentKey }
}

/** Read all immutable entries and current heads in one database snapshot.
 * @returns Catalog suitable for a preview and current-entry browsing.
 */
export async function readRecipeLibrary(): Promise<InspectedRecipeLibrarySnapshot> {
  const raw = await db.transaction(
    'r',
    db.recipeLibraryEntries,
    db.recipeLibraryHeads,
    readRawLibrary,
  )
  const entries: RecipeLibraryEntry[] = [],
    heads: RecipeLibraryHead[] = [],
    issues: RecipeLibraryIssue[] = []
  const sourceKeys = new Set(
    raw.heads.flatMap(row => (typeof row.key === 'string' ? [row.key] : [])),
  )
  for (const row of raw.entries) {
    const metadata = libraryEntryMetadataSchema.safeParse(row.value)
    if (metadata.success) sourceKeys.add(sourceKey(metadata.data.sourceId, metadata.data.recipeId))
    try {
      const entry = decodeStoredLibraryEntry(row.value)
      entries.push(entry)
      sourceKeys.add(sourceKey(entry.sourceId, entry.recipeId))
    } catch (cause) {
      issues.push({ kind: 'entry', key: String(row.key), message: errorMessage(cause) })
    }
  }
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  for (const row of raw.heads) {
    try {
      const head = headSchema.parse(row.value),
        entry = byId.get(head.entryId)
      if (!entry || head.key !== sourceKey(entry.sourceId, entry.recipeId))
        throw new Error('当前引用缺失、损坏或与配方来源不一致。')
      heads.push(head)
    } catch (cause) {
      issues.push({ kind: 'head', key: String(row.key), message: errorMessage(cause) })
    }
  }
  const activeKeys = new Set(heads.map(head => head.key))
  for (const entry of entries)
    if (!activeKeys.has(sourceKey(entry.sourceId, entry.recipeId))) {
      issues.push({
        kind: 'orphan',
        key: entry.id,
        message: '健康历史没有有效当前引用，请明确选择要采用的内容。',
      })
    }
  return {
    entries,
    heads,
    issues,
    storage: {
      entryIds: raw.entries.flatMap(row => (typeof row.key === 'string' ? [row.key] : [])),
      sourceKeys: [...sourceKeys],
    },
  }
}

/** Healthy histories whose source has no valid active content; never implicitly choose a version.
 * @param library - Inspected catalog.
 * @returns Healthy records available for explicit recovery.
 */
export function orphanedLibraryEntries(library: RecipeLibrarySnapshot): RecipeLibraryEntry[] {
  const keys = new Set(library.heads.map(head => head.key))
  return library.entries.filter(entry => !keys.has(sourceKey(entry.sourceId, entry.recipeId)))
}

/** Resolve the explicitly accepted version of each source recipe.
 * @param library - Captured catalog.
 * @returns Current entries in stable name/source order.
 */
export function currentLibraryEntries(library: RecipeLibrarySnapshot): RecipeLibraryEntry[] {
  const ids = new Set(library.heads.map(head => head.entryId))
  return library.entries
    .filter(entry => ids.has(entry.id))
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        a.sourceId.localeCompare(b.sourceId) ||
        a.recipeId.localeCompare(b.recipeId),
    )
}

/** List retained alternatives for the same source recipe, newest imports first.
 * @param current - Current active entry.
 * @param library - Consistent catalog snapshot.
 * @returns Earlier immutable records, excluding the active entry.
 */
export function libraryEntryHistory(
  current: RecipeLibraryEntry,
  library: RecipeLibrarySnapshot,
): RecipeLibraryEntry[] {
  return library.entries
    .filter(
      entry =>
        entry.id !== current.id &&
        entry.sourceId === current.sourceId &&
        entry.recipeId === current.recipeId,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
}

/** Review switching one recipe to retained content using the existing import transaction.
 * @param entryId - Selected historical record identity.
 * @param library - Fresh library snapshot used as the commit baseline.
 * @returns Single-item preview; committing it changes only the active library reference.
 */
export function previewLibraryHistoryRestore(
  entryId: string,
  library: InspectedRecipeLibrarySnapshot,
): RecipeImportPreview & { rows: [RecipeImportRow] } {
  const entry = library.entries.find(candidate => candidate.id === entryId)
  if (!entry) throw new Error('所选历史记录已不存在，请重新读取配方库。')
  const head = library.heads.find(item => item.key === sourceKey(entry.sourceId, entry.recipeId))
  const current = library.entries.find(item => item.id === head?.entryId)
  if (current?.id === entry.id) throw new Error('所选记录已是当前内容。')
  return captureImportPreview({
    id: generateId(),
    baseline: librarySnapshotBaseline(library),
    issues: [],
    rows: [
      {
        recipeId: entry.recipeId,
        candidate: structuredClone(entry),
        existing: structuredClone(current),
        reusable: structuredClone(entry),
        status: !current
          ? 'repair'
          : current.contentKey === entry.contentKey
            ? 'reuse'
            : 'conflict',
      },
    ] satisfies [RecipeImportRow],
  })
}

/** Compare a parsed package with the current library without writing anything.
 * @param incoming - Validated package including source definitions.
 * @param issues - Parser diagnostics, including explicitly excludable invalid items.
 * @param library - Catalog snapshot used for conflict detection.
 * @returns Detached candidate entries and a commit baseline.
 */
export function previewRecipeImport(
  incoming: ParsedRecipePackage,
  issues: RecipeImportIssue[],
  library: InspectedRecipeLibrarySnapshot,
): RecipeImportPreview {
  const entries = new Map(library.entries.map(entry => [entry.id, entry]))
  const heads = new Map(library.heads.map(head => [head.key, head.entryId]))
  return captureImportPreview({
    id: generateId(),
    baseline: librarySnapshotBaseline(library),
    issues: structuredClone(issues),
    rows: incoming.recipes.map(item => {
      const content = {
        name: item.name ?? item.recipe.machine_name,
        tags: item.tags,
        recipe: item.recipe,
        environment: incoming.environment,
        registry: incoming.registry,
      }
      const contentKey = libraryEntryContentKey(content)
      const existing = entries.get(heads.get(sourceKey(incoming.source.id, item.id)) ?? '')
      const reusable = library.entries.find(
        entry =>
          entry.sourceId === incoming.source.id &&
          entry.recipeId === item.id &&
          entry.contentKey === contentKey,
      )
      return {
        recipeId: item.id,
        candidate: structuredClone({
          id: generateId(),
          sourceId: incoming.source.id,
          sourceVersion: incoming.source.version,
          sourceName: incoming.source.name,
          recipeId: item.id,
          ...content,
          contentKey,
          createdAt: new Date().toISOString(),
        }),
        existing,
        reusable,
        status: !existing
          ? library.storage.sourceKeys.includes(sourceKey(incoming.source.id, item.id))
            ? 'repair'
            : 'new'
          : existing.contentKey === contentKey
            ? 'reuse'
            : 'conflict',
      }
    }),
  })
}

/** Commit one approved import atomically and return the durable acknowledgement.
 * @param inputPreview - Original view returned by this module; copies must be previewed again.
 * @param inputDecisions - Explicit selection and conflict decisions by source recipe ID.
 * @param excludeInvalid - Whether the user explicitly excluded every reported invalid item.
 * @returns IDs of the entries retained or accepted by this import.
 */
export async function commitRecipeImport(
  inputPreview: RecipeImportPreview,
  inputDecisions: Record<string, RecipeImportDecision>,
  excludeInvalid: boolean,
): Promise<string[]> {
  const preview = importPlans.get(inputPreview)
  if (!preview) throw new Error('导入预览已失效，请重新预览。')
  const decisions = { ...inputDecisions }
  if (preview.issues.some(issue => !issue.recipeKey))
    throw new Error('配方包存在整体错误，请修正后重新预览。')
  if (preview.issues.length && !excludeInvalid) throw new Error('请明确排除无效条目后保存。')
  const chosen = preview.rows.filter(row => decisions[row.recipeId] !== 'exclude')
  if (!chosen.length) throw new Error('请至少选择一条有效配方。')
  const writes = chosen.map(row => {
    const decision = decisions[row.recipeId]
    if (decision === 'keep') {
      if (!row.existing) throw new Error(`配方 ${row.recipeId} 没有可保留的库内容。`)
      return { entry: row.existing, add: false }
    }
    if (decision !== 'accept') throw new Error(`请决定如何保存配方 ${row.recipeId}。`)
    return { entry: row.reusable ?? row.candidate, add: !row.reusable }
  })
  const planKey = canonicalLibraryContent({
    baseline: preview.baseline,
    rows: preview.rows,
    issues: preview.issues,
    decisions,
    excludeInvalid,
  })
  return db.transaction(
    'rw',
    db.recipeLibraryEntries,
    db.recipeLibraryHeads,
    db.recipeLibraryImports,
    async () => {
      const committed = await db.recipeLibraryImports.get(preview.id)
      if (committed) {
        if (committed.planKey !== planKey) throw new Error('该预览已经保存，新的选择需要重新预览。')
        return committed.entryIds
      }
      await assertLibraryBaseline(preview.baseline)
      for (const { entry, add } of writes) {
        if (add) await db.recipeLibraryEntries.add(entry)
        await db.recipeLibraryHeads.put({
          key: sourceKey(entry.sourceId, entry.recipeId),
          entryId: entry.id,
        })
      }
      const ids = writes.map(({ entry }) => entry.id)
      await db.recipeLibraryImports.add({
        id: preview.id,
        planKey,
        entryIds: ids,
        importedAt: new Date().toISOString(),
      })
      return ids
    },
  )
}
