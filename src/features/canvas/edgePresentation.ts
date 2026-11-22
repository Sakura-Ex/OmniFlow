import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import { SplitterNodeDataSchema } from '@/common/schemas/splitter.schema'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { buildResourceId } from '@/common/utils/resourceId'

/** Proven resource identity for one existing directional port. */
interface EdgePortIdentity {
  resourceId: string
  category: string
  global: boolean
}

/** Resolve only persistent ports of the requested direction; never infer from handle text.
 * @param node - Connected node, possibly missing.
 * @param recipe - Authoritative evaluated recipe, if this is a recipe node.
 * @param handle - Persistent port identifier.
 * @param direction - Required connection endpoint direction.
 * @returns A verified port identity, or null for missing/ambiguous ports.
 */
function portIdentity(
  node: Node | undefined,
  recipe: RecipeNodeData | undefined,
  handle: string | null | undefined,
  direction: 'input' | 'output',
): EdgePortIdentity | null {
  if (!node || !handle) return null
  let ports: Array<
    { portId?: string; category?: string; id?: string; routing_mode?: string } | null | undefined
  > = []
  if (node.type === 'recipeNode')
    ports =
      recipe?._computed?.final_ports
        .filter(port => port.direction === direction)
        .map(port => port.port) ?? []
  else if (node.type === 'splitterNode') {
    const parsed = SplitterNodeDataSchema.safeParse(stripCalculationResults(node.data))
    if (parsed.success) ports = direction === 'input' ? [parsed.data.input] : parsed.data.outputs
  } else if (
    (node.type === 'sourceNode' && direction === 'output') ||
    (node.type === 'targetNode' && direction === 'input')
  ) {
    ports = Array.isArray(node.data.ports) ? node.data.ports : []
  }
  const matches = ports.filter(port => port?.portId === handle)
  const port = matches.length === 1 ? matches[0] : undefined
  if (
    !port ||
    typeof port.category !== 'string' ||
    !port.category.trim() ||
    typeof port.id !== 'string' ||
    !port.id.trim()
  )
    return null
  return {
    resourceId: buildResourceId(port.category, port.id),
    category: port.category,
    global: port.routing_mode === 'global',
  }
}

/** Inspect both endpoints without compiling the graph or inventing transported amounts.
 * @param edge - Persisted connection endpoints.
 * @param source - Existing source node.
 * @param target - Existing target node.
 * @param sourceRecipe - Authoritative source recipe.
 * @param targetRecipe - Authoritative target recipe.
 * @returns Confirmed resource identity or an explicit unresolved reason, retaining endpoint evidence.
 */
export function edgePresentation(
  edge: Pick<Edge, 'sourceHandle' | 'targetHandle'>,
  source: Node | undefined,
  target: Node | undefined,
  sourceRecipe?: RecipeNodeData,
  targetRecipe?: RecipeNodeData,
) {
  const from = portIdentity(source, sourceRecipe, edge.sourceHandle, 'output')
  const to = portIdentity(target, targetRecipe, edge.targetHandle, 'input')
  const reason: 'missingPort' | 'resourceMismatch' | 'globalPort' | null =
    !from || !to
      ? 'missingPort'
      : from.resourceId !== to.resourceId
        ? 'resourceMismatch'
        : from.global || to.global
          ? 'globalPort'
          : null
  return {
    source: from,
    target: to,
    reason,
    resourceId: reason ? null : (from?.resourceId ?? null),
  }
}
