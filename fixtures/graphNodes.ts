import type { GraphNode, GraphNodeOf } from '@/common/types/graphNode'
import { assertRecipeNodeData } from '@/common/schemas/recipe.schema'
import type { EndpointPort } from '@/common/types/recipe'

/** Graph fixture source or target containing an editable port list. */
type EndpointWithPorts = (GraphNodeOf<'sourceNode'> | GraphNodeOf<'targetNode'>) & { data: { ports: EndpointPort[] } }

/** Narrow endpoint declarations without copying their mutable fixture data. */
function hasEndpointPorts(node: GraphNode | undefined): node is EndpointWithPorts {
  return !!node && (node.type === 'sourceNode' || node.type === 'targetNode') && Array.isArray(node.data.ports)
}

/** Require a fixture endpoint before accessing its editable port declaration. */
export function endpointNode(node: GraphNode | undefined) {
  if (!hasEndpointPorts(node)) throw new Error('Expected an endpoint fixture with declared ports')
  return node
}

/** Require a fixture splitter before changing its allocation declaration. */
export function splitterNode(node: GraphNode | undefined) {
  if (!node || node.type !== 'splitterNode') throw new Error('Expected a splitter fixture node')
  return node
}

/** Require a recipe view while its authoritative declaration stays in the recipe owner. */
export function recipeNode(node: GraphNode | undefined) {
  if (!node || node.type !== 'recipeNode') throw new Error('Expected a recipe fixture node')
  return node
}

/** Require authoritative snapshot data, retaining the original object for identity assertions. */
export function snapshotRecipe(node: GraphNode) {
  const recipe = recipeNode(node).data
  assertRecipeNodeData(recipe)
  return recipe
}
