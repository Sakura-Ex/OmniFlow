import { stripCalculationResults } from '@/common/utils/calculationState'
import { normalizeEndpointData } from '@/features/recipe/recipe.endpointNorm'
import type { GraphNode, GraphNodeOf } from '@/common/types/graphNode'
import { assertRecipeNodeData, RecipeNodeDataSchema } from '@/common/schemas/recipe.schema'
import type { EndpointPort, RecipeNodeData } from '@/common/types/recipe'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'
import { SplitterNodeDataSchema } from '@/common/schemas/splitter.schema'
import { GraphNodeSchema } from '@/common/schemas/graphNode.schema'

/** Node kinds with the arrays guaranteed by normalization. */
type NormalizedCanvasNode =
  | (Omit<GraphNodeOf<'recipeNode'>, 'data'> & { data: ReturnType<typeof ensureRecipeDataShape> })
  | (Omit<GraphNodeOf<'sourceNode'>, 'data'> & {
      data: GraphNodeOf<'sourceNode'>['data'] & { ports: EndpointPort[] }
    })
  | (Omit<GraphNodeOf<'targetNode'>, 'data'> & {
      data: GraphNodeOf<'targetNode'>['data'] & { ports: EndpointPort[] }
    })
  | GraphNodeOf<'splitterNode'>

/** Check a proposed canvas payload at the application boundary.
 * @param input - Proposed node assembled from external or draft data.
 * @returns A node whose kind and editable data agree.
 */
export function parseCanvasNode(input: unknown): GraphNode {
  return GraphNodeSchema.parse(input)
}

/** Validate full recipe drafts separately from the canvas's lightweight recipe projections.
 * @param draft - Editable recipe submission.
 * @returns Validation outcome with original schema diagnostics on failure.
 */
export function validateRecipeDraft(draft: RecipeNodeData) {
  return RecipeNodeDataSchema.safeParse(draft)
}

/** Normalize editable nodes without erasing the kind/payload association.
 * @param node - Typed editable graph node.
 * @returns A normalized independent node of the same kind.
 */
export function normalizeCanvasNode(node: GraphNode): NormalizedCanvasNode {
  switch (node.type) {
    case 'recipeNode': {
      const data = stripCalculationResults(node.data)
      assertRecipeNodeData(data)
      return { ...node, data: ensureRecipeDataShape(data) }
    }
    case 'sourceNode':
      return {
        ...node,
        data: normalizeEndpointData({
          ...stripCalculationResults(node.data),
          mode: node.data.mode ?? 'infinite',
        }),
      }
    case 'targetNode':
      return {
        ...node,
        data: normalizeEndpointData({
          ...stripCalculationResults(node.data),
          mode: node.data.mode ?? 'maximize',
        }),
      }
    case 'splitterNode': {
      const normalized: GraphNodeOf<'splitterNode'> = {
        ...node,
        data: SplitterNodeDataSchema.parse(stripCalculationResults(node.data)),
      }
      return normalized
    }
  }
}
