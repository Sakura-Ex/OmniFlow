import type { GraphNode as Node } from '@/common/types/graphNode'
import { requireRecipeNodeData } from '@/common/schemas/recipe.schema'
import type { Resource } from '@/common/types/resource'
import type { UnitSnapshot } from '@/common/types/units'
import { flattenRecipeResources } from '@/common/utils/recipeResources'
import { previewModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { selectResourceRegistry, type ResourceRegistrySnapshot } from '@/features/resource-registry/resourceDependencies'

/** Resolve resource declarations used by a copied subgraph, including generated recipe ports and BOM.
 * @param nodes - Selected nodes, whose recipe data is authoritative.
 * @param environment - Source unit environment used to generate ports.
 * @param registry - Complete source declarations.
 * @returns Only resource declarations needed by the copied subgraph.
 */
export function clipboardResourceDependencies(nodes: Node[], environment: UnitSnapshot, registry: ResourceRegistrySnapshot): ResourceRegistrySnapshot {
  const resources: Pick<Resource, 'category' | 'id'>[] = []
  for (const node of nodes) {
    if (node.type === 'recipeNode') {
      const recipe = requireRecipeNodeData(node.data)
      const payload = previewModifierPipeline(recipe, environment)
      resources.push(...flattenRecipeResources(recipe), ...payload.final_ports.map(item => item.port), ...payload.bom_occupancy.map(item => item.resource))
    } else if (node.type === 'splitterNode') {
      resources.push(node.data.input, ...node.data.outputs)
    } else resources.push(...(node.data.ports ?? []))
  }
  return selectResourceRegistry(resources, registry)
}
