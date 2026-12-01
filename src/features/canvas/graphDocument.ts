import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { assertRecipeNodeData } from '@/common/schemas/recipe.schema'
import type { RecipeNodeData } from '@/common/types/recipe'
import { normalizeCanvasNode } from './canvas.validators'

/** Normalized nodes retain the optional view fields declared on the editable node. */
type NormalizedNode = ReturnType<typeof normalizeCanvasNode> & Node

/** The authoritative recipe has the normalized port arrays. */
type NormalizedRecipe = Extract<NormalizedNode, { type: 'recipeNode' }>['data']

/**
 * Normalize editable identity independently of whether a recipe is currently runnable.
 * @returns Normalized nodes, independent recipes and unchanged edges.
 * @param nodes - Canvas nodes.
 * @param edges - Canvas edges with persistent port handles.
 * @param recipes - Authoritative recipes keyed by node identity.
 */
export function normalizeGraph(
  nodes: Node[],
  edges: Edge[],
  recipes: Record<string, RecipeNodeData> = {},
) {
  const nextRecipes: Record<string, NormalizedRecipe> = {}
  const nextNodes = nodes.map((node): NormalizedNode => {
    const recipe = Object.hasOwn(recipes, node.id) ? recipes[node.id] : undefined
    const normalized = normalizeCanvasNode(
      node.type === 'recipeNode' ? { ...node, data: recipe ?? node.data } : node,
    )
    if (normalized.type === 'recipeNode') {
      const recipe = normalized.data
      assertRecipeNodeData(recipe)
      recipe.inputs = recipe.base_inputs
      recipe.outputs = recipe.base_outputs
      nextRecipes[node.id] = recipe
    }
    return normalized
  })
  return { nodes: nextNodes, edges, recipes: nextRecipes }
}
