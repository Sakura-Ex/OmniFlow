import { UtcDateTimeSchema } from '@/common/schemas/dateTime.schema'
import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import { z } from 'zod'
import { RecipeNodeDataSchema } from '@/common/schemas/recipe.schema'
import { UnitSnapshotSchema } from '@/common/schemas/units.schema'
import { encodeCanvasDocument, readCanvasDocument } from '@/features/file-io/canvasDocument'
import {
  CANVAS_DOCUMENT_VERSION,
  ExpandedRegistrySchema,
  PersistedDocumentSchema,
} from '@/features/file-io/compactDocument'

const identity = z
  .string()
  .min(1)
  .max(512)
  .refine(value => value.trim() === value)
/** Shared metadata contract for stored records and portable backups. */
export const libraryEntryMetadataSchema = z.object({
  id: identity,
  sourceId: identity,
  sourceVersion: identity.optional(),
  sourceName: z.string().optional(),
  recipeId: identity,
  name: z.string(),
  tags: z.array(z.string()),
  createdAt: UtcDateTimeSchema,
})
/** Validate storage before encoding can normalize incomplete or damaged inputs. */
export const storedLibraryEntrySchema = libraryEntryMetadataSchema.extend({
  recipe: RecipeNodeDataSchema,
  environment: UnitSnapshotSchema,
  registry: ExpandedRegistrySchema,
  contentKey: z.unknown().optional(),
})
/** Portable content uses the existing document codec. */
export const libraryRecipeContentSchema = PersistedDocumentSchema.pick({
  environment: true,
  registry: true,
  domain: true,
})

/** Apply the stronger template contract before the document codec fills defaults.
 * @param content - Structurally checked portable recipe content.
 * @returns Fully validated template inputs.
 */
export function decodeLibraryRecipeContent(content: z.infer<typeof libraryRecipeContentSchema>) {
  for (const definition of Object.values(content.domain.definitions)) {
    if (definition.duration_seconds <= 0) throw new Error('配方周期必须大于零。')
    if (!definition.outputs.length) throw new Error('配方至少需要一个产出。')
    if ([...definition.inputs, ...definition.outputs].some(port => port.amount <= 0))
      throw new Error('基础投入产出数量必须大于零。')
  }
  const document = readCanvasDocument({
    version: CANVAS_DOCUMENT_VERSION,
    ...content,
    networkConfiguration: { version: 1, ports: {}, machines: {} },
    ui: {
      nodes: [{ id: 'template', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
      groups: [],
    },
  }).document
  const recipe = document.domain.recipes.template
  if (!recipe) throw new Error('Missing recipe: template')
  return {
    recipe,
    environment: document.environment,
    registry: document.registry,
  }
}

/** Encode a library template with the shared persistence codec, without storing graph scaffolding.
 * @param entry - Recipe and the environment that gives its quantities meaning.
 * @returns Compact authoritative content for comparison or backup.
 */
export function encodeLibraryRecipeContent(
  entry: Pick<RecipeLibraryEntry, 'recipe' | 'environment' | 'registry'>,
) {
  const { environment, registry, domain } = encodeCanvasDocument({
    environment: entry.environment,
    registry: entry.registry,
    networkConfiguration: { version: 1, ports: {}, machines: {} },
    ui: {
      nodes: [{ id: 'template', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
      groups: [],
    },
    domain: { recipes: { template: entry.recipe } },
  })
  return { environment, registry, domain }
}
