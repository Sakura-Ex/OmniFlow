import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import { shallow } from 'zustand/vanilla/shallow'

/**
 * Stable model snapshot excludes presentation fields and construction bookkeeping.
 * @param nodes - Canvas nodes.
 * @param edges - Canvas connections.
 * @param recipes - Authoritative recipes.
 * @param configuration - Explicit network assumptions.
 * @param environment - Unit snapshot.
 * @returns Identity key for edit detection.
 */
export function calculationDocumentKey(
  nodes: Node[],
  edges: Edge[],
  recipes: Record<string, RecipeNodeData>,
  configuration: unknown,
  environment: unknown,
): string {
  return JSON.stringify(
    [
      nodes.map(calculationNode),
      edges.map(calculationEdge),
      Object.fromEntries(
        Object.entries(recipes).map(([id, recipe]) => [id, calculationRecipe(recipe)]),
      ),
      configuration,
      environment,
    ],
    calculationField,
  )
}

const transient = new Set([
  'machines_exact',
  'machines_actual',
  'operating_equivalent',
  'recommended_installed',
  'fixed_installed',
  'planned_installed',
  'existing_installed',
  'additional_installed',
  'port_throughputs',
  'utilization',
  'actual_amounts',
  '_computed',
  'selected',
  'dragging',
  'width',
  'height',
  'positionAbsolute',
  'displayUnit',
])
/** Apply the same recursive runtime-field exclusions to keys and branch comparisons.
 * @param key - Serialized property.
 * @param value - Property value.
 * @returns Input value or omitted runtime field.
 */
function calculationField(key: string, value: unknown) {
  return transient.has(key) ? undefined : value
}
/** Recipe calculation inputs come exclusively from the recipe owner.
 * @param node - Canvas node.
 * @returns Topology and endpoint inputs.
 */
function calculationNode(node: Node) {
  return { id: node.id, type: node.type, data: node.type === 'recipeNode' ? undefined : node.data }
}
/** Connection identity excludes visual labels and interaction state.
 * @param edge - Canvas edge.
 * @returns Connection topology.
 */
function calculationEdge(edge: Edge) {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle,
    targetHandle: edge.targetHandle,
  }
}
/** Normalize compatibility aliases without making installation bookkeeping an input.
 * @param recipe - Authoritative recipe.
 * @returns Calculation inputs.
 */
function calculationRecipe(recipe: RecipeNodeData) {
  const { is_implemented, ...inputs } = recipe
  void is_implemented
  // Compatibility aliases may lag behind authoritative normalized ports.
  return {
    ...inputs,
    inputs: recipe.base_inputs ?? recipe.inputs,
    outputs: recipe.base_outputs ?? recipe.outputs,
  }
}

/** Raw owner inputs for the same semantic projection used by calculationDocumentKey. */
export type CalculationInputs = Parameters<typeof calculationDocumentKey>

/** Compare changed input branches; runtime notifications never serialize the whole model.
 * @param previous - Last observed owners.
 * @param next - Current owners.
 * @returns Whether the calculation key would remain unchanged.
 */
export function sameCalculationInputs(
  previous: CalculationInputs,
  next: CalculationInputs,
): boolean {
  const [nodes, edges, recipes, configuration, environment] = next
  if (configuration !== previous[3] || environment !== previous[4]) return false
  /**
   * Compare serialized projections after filtering calculation-irrelevant fields.
   * @param a - First projection to compare.
   * @param b - Second projection to compare.
   * @returns Whether the two filtered serializations match.
   */
  const equalProjection = (a: unknown, b: unknown) =>
    JSON.stringify(a, calculationField) === JSON.stringify(b, calculationField)
  if (
    nodes !== previous[0] &&
    (nodes.length !== previous[0].length ||
      !nodes.every((node, index) => {
        // Equal-length store arrays are dense, so each position has an old node.
        const old = previous[0][index]!
        if (node === old) return true
        const a = calculationNode(node),
          b = calculationNode(old)
        return shallow(a, b) || equalProjection(a, b)
      }))
  )
    return false
  if (
    edges !== previous[1] &&
    (edges.length !== previous[1].length ||
      !edges.every((edge, index) => {
        // Equal-length store arrays are dense, so each position has an old edge.
        const old = previous[1][index]!
        return edge === old || equalProjection(calculationEdge(edge), calculationEdge(old))
      }))
  )
    return false
  if (
    recipes !== previous[2] &&
    (Object.keys(recipes).length !== Object.keys(previous[2]).length ||
      !Object.entries(recipes).every(([id, recipe]) => {
        const old = previous[2][id]
        return (
          recipe === old ||
          (!!old && equalProjection(calculationRecipe(recipe), calculationRecipe(old)))
        )
      }))
  )
    return false
  return true
}

/** One in-flight request; editing and subsequent runs invalidate its acceptance token. */
export class CalculationSession {
  private generation = 0
  private controller?: AbortController
  /** Invalidate evidence and abort the run; transport owns queued-work cancellation. */
  invalidate() {
    this.generation++
    this.controller?.abort()
  }
  /** Start a fresh acceptance token.
   * @returns Abort signal and revision acceptance predicate.
   */
  begin() {
    this.invalidate()
    const generation = this.generation
    this.controller = new AbortController()
    return {
      signal: this.controller.signal,
      /**
       * Check that the captured generation still owns a live request.
       * @returns Whether the generation remains current and its signal remains active.
       */
      isCurrent: () => generation === this.generation && !this.controller?.signal.aborted,
    }
  }
}
