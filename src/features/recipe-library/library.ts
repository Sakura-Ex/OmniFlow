import { db } from '@/common/db/omniflowDb'
import type { RecipeLibraryEntry, RecipeLibraryHead } from '@/common/types/recipeLibrary'
import { generateId } from '@/common/utils/id'
import type { ParsedRecipePackage, RecipeImportIssue } from './recipePackage'
import { recipeLibraryDependencies } from './libraryDependencies'
import { encodeLibraryRecipeContent } from './libraryRecipeContent'

/** Complete local catalog state used for a consistent preview. */
export interface RecipeLibrarySnapshot {
  entries: RecipeLibraryEntry[]
  heads: RecipeLibraryHead[]
}

/** One validated source item and its relationship to the local catalog. */
export interface RecipeImportRow {
  recipeId: string
  candidate: RecipeLibraryEntry
  existing?: RecipeLibraryEntry
  reusable?: RecipeLibraryEntry
  status: 'new' | 'reuse' | 'conflict'
}

/** Detached import plan; saving it affects the library, never the canvas. */
export interface RecipeImportPreview {
  id: string
  baseline: string
  rows: RecipeImportRow[]
  issues: RecipeImportIssue[]
}

/** Explicit per-item decision; conflict replacement preserves the old immutable entry. */
export type RecipeImportDecision = 'accept' | 'keep' | 'exclude'

/** Stable content comparison without object-key-order or hash collisions.
 * @param value - JSON-compatible content.
 * @returns Canonical comparison string.
 */
export function canonicalLibraryContent(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalLibraryContent).join(',')}]`
  if (value !== null && typeof value === 'object') return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonicalLibraryContent(item)}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

const sourceKey = (sourceId: string, recipeId: string) => JSON.stringify([sourceId, recipeId])
const baselineKey = (heads: RecipeLibraryHead[]) => canonicalLibraryContent([...heads].sort((a, b) => a.key.localeCompare(b.key)))

/** Compare library meaning using only the definitions needed by the template.
 * @param entry - Recipe content and its source environment.
 * @returns Canonical content, independent of library record identity.
 */
export function libraryEntryContentKey(entry: Pick<RecipeLibraryEntry, 'name' | 'tags' | 'recipe' | 'environment' | 'registry'>): string {
  const required = recipeLibraryDependencies(entry.recipe, entry.environment, entry.registry)
  return canonicalLibraryContent({ name: entry.name, tags: entry.tags,
    content: encodeLibraryRecipeContent({ recipe: entry.recipe, ...required }) })
}

/** Read all immutable entries and current heads in one database snapshot.
 * @returns Catalog suitable for a preview and current-entry browsing.
 */
export async function readRecipeLibrary(): Promise<RecipeLibrarySnapshot> {
  const snapshot = await db.transaction('r', db.recipeLibraryEntries, db.recipeLibraryHeads, async () => ({
    entries: await db.recipeLibraryEntries.toArray(), heads: await db.recipeLibraryHeads.toArray(),
  }))
  // The persisted comparison string is a cache, never a source of recipe meaning.
  return { ...snapshot, entries: snapshot.entries.map(entry => ({ ...entry, contentKey: libraryEntryContentKey(entry) })) }
}

/** Resolve the explicitly accepted version of each source recipe.
 * @param library - Captured catalog.
 * @returns Current entries in stable name/source order.
 */
export function currentLibraryEntries(library: RecipeLibrarySnapshot): RecipeLibraryEntry[] {
  const ids = new Set(library.heads.map(head => head.entryId))
  return library.entries.filter(entry => ids.has(entry.id)).sort((a, b) => a.name.localeCompare(b.name) || a.sourceId.localeCompare(b.sourceId) || a.recipeId.localeCompare(b.recipeId))
}

/** List retained alternatives for the same source recipe, newest imports first.
 * @param current - Current active entry.
 * @param library - Consistent catalog snapshot.
 * @returns Earlier immutable records, excluding the active entry.
 */
export function libraryEntryHistory(current: RecipeLibraryEntry, library: RecipeLibrarySnapshot): RecipeLibraryEntry[] {
  return library.entries.filter(entry => entry.id !== current.id && entry.sourceId === current.sourceId && entry.recipeId === current.recipeId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
}

/** Review switching one recipe to retained content using the existing import transaction.
 * @param entryId - Selected historical record identity.
 * @param library - Fresh library snapshot used as the commit baseline.
 * @returns Single-item preview; committing it changes only the active library reference.
 */
export function previewLibraryHistoryRestore(entryId: string, library: RecipeLibrarySnapshot): RecipeImportPreview {
  const entry = library.entries.find(candidate => candidate.id === entryId)
  if (!entry) throw new Error('所选历史记录已不存在，请重新读取配方库。')
  const head = library.heads.find(item => item.key === sourceKey(entry.sourceId, entry.recipeId))
  const current = library.entries.find(item => item.id === head?.entryId)
  if (!current) throw new Error('该配方的当前内容引用无效，请检查配方库。')
  if (current.id === entry.id) throw new Error('所选记录已是当前内容。')
  return {
    id: generateId(), baseline: baselineKey(library.heads), issues: [],
    rows: [{ recipeId: entry.recipeId, candidate: structuredClone(entry), existing: structuredClone(current), reusable: structuredClone(entry),
      status: current.contentKey === entry.contentKey ? 'reuse' : 'conflict' }],
  }
}

/** Compare a parsed package with the current library without writing anything.
 * @param incoming - Validated package including source definitions.
 * @param issues - Parser diagnostics, including explicitly excludable invalid items.
 * @param library - Catalog snapshot used for conflict detection.
 * @returns Detached candidate entries and a commit baseline.
 */
export function previewRecipeImport(incoming: ParsedRecipePackage, issues: RecipeImportIssue[], library: RecipeLibrarySnapshot): RecipeImportPreview {
  const entries = new Map(library.entries.map(entry => [entry.id, entry]))
  const heads = new Map(library.heads.map(head => [head.key, head.entryId]))
  return {
    id: generateId(), baseline: baselineKey(library.heads), issues: structuredClone(issues),
    rows: incoming.recipes.map(item => {
      const content = { name: item.name ?? item.recipe.machine_name ?? item.id, tags: item.tags, recipe: item.recipe, environment: incoming.environment, registry: incoming.registry }
      const contentKey = libraryEntryContentKey(content)
      const existing = entries.get(heads.get(sourceKey(incoming.source.id, item.id)) ?? '')
      const reusable = library.entries.find(entry => entry.sourceId === incoming.source.id && entry.recipeId === item.id && entry.contentKey === contentKey)
      return {
        recipeId: item.id,
        candidate: structuredClone({ id: generateId(), sourceId: incoming.source.id, sourceVersion: incoming.source.version,
          sourceName: incoming.source.name, recipeId: item.id, ...content, contentKey, createdAt: new Date().toISOString() }),
        existing, reusable, status: !existing ? 'new' : existing.contentKey === contentKey ? 'reuse' : 'conflict',
      }
    }),
  }
}

/** Commit one approved import atomically and return the durable acknowledgement.
 * @param preview - Previously reviewed package and baseline.
 * @param decisions - Explicit selection and conflict decisions by source recipe ID.
 * @param excludeInvalid - Whether the user explicitly excluded every reported invalid item.
 * @returns IDs of the entries retained or accepted by this import.
 */
export async function commitRecipeImport(preview: RecipeImportPreview, decisions: Record<string, RecipeImportDecision>, excludeInvalid: boolean): Promise<string[]> {
  if (preview.issues.some(issue => !issue.recipeKey)) throw new Error('配方包存在整体错误，请修正后重新预览。')
  if (preview.issues.length && !excludeInvalid) throw new Error('请明确排除无效条目后保存。')
  const chosen = preview.rows.filter(row => decisions[row.recipeId] !== 'exclude')
  if (!chosen.length) throw new Error('请至少选择一条有效配方。')
  for (const row of chosen) {
    if (decisions[row.recipeId] !== 'accept' && decisions[row.recipeId] !== 'keep') throw new Error(`请决定如何保存配方 ${row.recipeId}。`)
    if (decisions[row.recipeId] === 'keep' && !row.existing) throw new Error(`配方 ${row.recipeId} 没有可保留的库内容。`)
  }
  const planKey = canonicalLibraryContent({ baseline: preview.baseline, rows: preview.rows, issues: preview.issues, decisions, excludeInvalid })
  return db.transaction('rw', db.recipeLibraryEntries, db.recipeLibraryHeads, db.recipeLibraryImports, async () => {
    const committed = await db.recipeLibraryImports.get(preview.id)
    if (committed) {
      if (committed.planKey !== planKey) throw new Error('该预览已经保存，新的选择需要重新预览。')
      return committed.entryIds
    }
    if (baselineKey(await db.recipeLibraryHeads.toArray()) !== preview.baseline) throw new Error('配方库已改变，请重新预览后再保存。')
    const ids: string[] = []
    for (const row of chosen) {
      const entry = decisions[row.recipeId] === 'keep' ? row.existing! : row.reusable ?? row.candidate
      if (!await db.recipeLibraryEntries.get(entry.id)) await db.recipeLibraryEntries.add(entry)
      await db.recipeLibraryHeads.put({ key: sourceKey(entry.sourceId, entry.recipeId), entryId: entry.id })
      ids.push(entry.id)
    }
    await db.recipeLibraryImports.add({ id: preview.id, planKey, entryIds: ids, importedAt: new Date().toISOString() })
    return ids
  })
}
