import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import { encodeCanvasDocument } from '@/features/file-io/canvasDocument'

/** Encode a library template with the shared persistence codec, without storing graph scaffolding.
 * @param entry - Recipe and the environment that gives its quantities meaning.
 * @returns Compact authoritative content for comparison or backup.
 */
export function encodeLibraryRecipeContent(entry: Pick<RecipeLibraryEntry, 'recipe' | 'environment' | 'registry'>) {
  const { environment, registry, domain } = encodeCanvasDocument({
    environment: entry.environment, registry: entry.registry,
    networkConfiguration: { version: 1, ports: {}, machines: {} },
    ui: { nodes: [{ id: 'template', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }], edges: [], groups: [] },
    domain: { recipes: { template: entry.recipe } },
  })
  return { environment, registry, domain }
}
