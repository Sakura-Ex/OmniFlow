import { validateResourceRegistryIdentity } from '@/common/utils/resourceId'
import { validateRecipeResourceCategories } from '@/common/utils/recipeResources'
import { validateModifierInstances } from '@/features/modifier/modifier.validation'
import { db } from '@/common/db/omniflowDb'
import type { RecipeLibraryEntry, RecipeLibraryHead } from '@/common/types/recipeLibrary'
import { errorMessage } from '@/common/utils/errorMessage'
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
export const librarySourceKey = (sourceId: string, recipeId: string) =>
  JSON.stringify([sourceId, recipeId])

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
    if (metadata.success)
      sourceKeys.add(librarySourceKey(metadata.data.sourceId, metadata.data.recipeId))
    try {
      const entry = decodeStoredLibraryEntry(row.value)
      entries.push(entry)
      sourceKeys.add(librarySourceKey(entry.sourceId, entry.recipeId))
    } catch (cause) {
      issues.push({ kind: 'entry', key: String(row.key), message: errorMessage(cause) })
    }
  }
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  for (const row of raw.heads) {
    try {
      const head = headSchema.parse(row.value),
        entry = byId.get(head.entryId)
      if (!entry || head.key !== librarySourceKey(entry.sourceId, entry.recipeId))
        throw new Error('当前引用缺失、损坏或与配方来源不一致。')
      heads.push(head)
    } catch (cause) {
      issues.push({ kind: 'head', key: String(row.key), message: errorMessage(cause) })
    }
  }
  const activeKeys = new Set(heads.map(head => head.key))
  for (const entry of entries)
    if (!activeKeys.has(librarySourceKey(entry.sourceId, entry.recipeId))) {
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
  return library.entries.filter(
    entry => !keys.has(librarySourceKey(entry.sourceId, entry.recipeId)),
  )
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
