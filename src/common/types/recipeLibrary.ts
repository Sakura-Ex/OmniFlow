import type { RecipeNodeData } from './recipe'
import type { UnitSnapshot } from './units'
import type { GlobalResourceTableState } from './registry'

/** Frozen local library content; canvas instances receive their own copy. */
export interface RecipeLibraryEntry {
  id: string
  sourceId: string
  sourceVersion?: string
  sourceName?: string
  recipeId: string
  name: string
  tags: string[]
  recipe: RecipeNodeData
  environment: UnitSnapshot
  registry: Pick<GlobalResourceTableState, 'categories' | 'overrides' | 'entries'>
  contentKey: string
  createdAt: string
}

/** Latest explicitly accepted content for one source recipe identity. */
export interface RecipeLibraryHead {
  key: string
  entryId: string
}

/** Idempotent acknowledgement of a committed local import preview. */
export interface RecipeLibraryImport {
  id: string
  planKey: string
  entryIds: string[]
  importedAt: string
}
