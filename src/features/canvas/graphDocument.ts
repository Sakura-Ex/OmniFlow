import type { Node, Edge } from 'reactflow'
import type { RecipeNodeData } from '@/common/types/recipe'
import { normalizeCanvasNode } from './canvas.validators'

/**
 * Normalize editable identity independently of whether a recipe is currently runnable.
 * @returns Normalized nodes, independent recipes and unchanged edges.
 * @param nodes - Canvas nodes.
 * @param edges - Canvas edges with persistent port handles.
 * @param recipes - Authoritative recipes keyed by node identity.
 */
export function normalizeGraph(nodes: Node[], edges: Edge[], recipes: Record<string, RecipeNodeData> = {}) {
  const nextRecipes: Record<string, RecipeNodeData> = {}
  const nextNodes = nodes.map((node) => {
    const normalized = normalizeCanvasNode(node.type === 'recipeNode' ? { ...node, data: recipes[node.id] ?? node.data } : node)
    if (node.type === 'recipeNode') {
      const recipe = normalized.data as RecipeNodeData
      recipe.inputs = recipe.base_inputs ?? recipe.inputs
      recipe.outputs = recipe.base_outputs ?? recipe.outputs
      nextRecipes[node.id] = recipe
    }
    return normalized
  })
  return { nodes: nextNodes, edges, recipes: nextRecipes }
}
