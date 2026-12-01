import { db } from '@/common/db/omniflowDb'
import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import { generateId } from '@/common/utils/id'
import type { ParsedRecipePackage, RecipeImportIssue } from './recipePackage'
import {
  assertLibraryBaseline,
  canonicalLibraryContent,
  libraryEntryContentKey,
  librarySnapshotBaseline,
  librarySourceKey,
  type InspectedRecipeLibrarySnapshot,
} from './libraryCatalog'

export {
  assertLibraryBaseline,
  canonicalLibraryContent,
  currentLibraryEntries,
  libraryEntryContentKey,
  libraryEntryHistory,
  librarySnapshotBaseline,
  orphanedLibraryEntries,
  readRecipeLibrary,
  type InspectedRecipeLibrarySnapshot,
  type RecipeLibrarySnapshot,
} from './libraryCatalog'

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
  const head = library.heads.find(
    item => item.key === librarySourceKey(entry.sourceId, entry.recipeId),
  )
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
      const existing = entries.get(heads.get(librarySourceKey(incoming.source.id, item.id)) ?? '')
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
          ? library.storage.sourceKeys.includes(librarySourceKey(incoming.source.id, item.id))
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
          key: librarySourceKey(entry.sourceId, entry.recipeId),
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
