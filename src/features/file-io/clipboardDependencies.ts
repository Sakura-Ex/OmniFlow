import type { GraphNode as Node } from '@/common/types/graphNode'
import { requireRecipeNodeData } from '@/common/schemas/recipe.schema'
import type { Resource } from '@/common/types/resource'
import type { UnitExpression, UnitSnapshot } from '@/common/types/units'
import { defaultResourceUnit, legacyUnit } from '@/common/units/defaults'
import { flattenRecipeResources } from '@/common/utils/recipeResources'
import { previewModifierPipeline } from '@/features/modifier/modifier.pipeline'
import {
  selectResourceRegistry,
  type ResourceRegistrySnapshot,
} from '@/features/resource-registry/resourceDependencies'

/** Collect editable and generated ports without requiring a runnable network.
 * Store-backed copy and compact-reader paste both supply normalized overrides and endpoint ports.
 * @param nodes - Copied nodes with authoritative recipe data.
 * @param environment - Environment used for generated-port previews.
 * @returns Referenced resource declarations, including dormant editing inputs.
 */
function clipboardResources(nodes: Node[], environment: UnitSnapshot): Partial<Resource>[] {
  const resources: Partial<Resource>[] = []
  for (const node of nodes) {
    if (node.type === 'recipeNode') {
      const recipe = requireRecipeNodeData(node.data)
      const payload = previewModifierPipeline(recipe, environment)
      const overrides = recipe.recipe_type_utility_overrides
      if (overrides === undefined)
        throw new Error(`Missing normalized utility overrides: ${node.id}`)
      resources.push(
        ...recipe.inputs,
        ...recipe.outputs,
        ...flattenRecipeResources(recipe),
        ...Object.values(overrides),
        ...payload.final_ports.map(item => item.port),
        ...payload.bom_occupancy.map(item => item.resource),
      )
    } else if (node.type === 'splitterNode') resources.push(node.data.input, ...node.data.outputs)
    else {
      const ports = node.data.ports
      if (ports === undefined) throw new Error(`Missing endpoint ports: ${node.id}`)
      resources.push(...ports)
    }
  }
  return resources
}

/** Resolve resource declarations used by a copied subgraph, including generated recipe ports and BOM.
 * @param nodes - Selected nodes, whose recipe data is authoritative.
 * @param environment - Source unit environment used to generate ports.
 * @param registry - Complete source declarations.
 * @returns Only resource declarations needed by the copied subgraph.
 */
export function clipboardResourceDependencies(
  nodes: Node[],
  environment: UnitSnapshot,
  registry: ResourceRegistrySnapshot,
): ResourceRegistrySnapshot {
  const resources = clipboardResources(nodes, environment).flatMap(({ category, id }) =>
    category !== undefined && id !== undefined ? [{ category, id }] : [],
  )
  return selectResourceRegistry(resources, registry)
}

/** Select actual unit roots and their derived/prefix closure, independently of unused source declarations.
 * @param nodes - Copied nodes with resolved editing inputs.
 * @param environment - Validated source environment.
 * @param registry - Source resource dictionary.
 * @returns Direct roots, required environment and resource declarations.
 */
export function clipboardDependencies(
  nodes: Node[],
  environment: UnitSnapshot,
  registry: ResourceRegistrySnapshot,
) {
  const resources = clipboardResources(nodes, environment)
  const declarations = selectResourceRegistry(
    resources.flatMap(({ category, id }) =>
      category !== undefined && id !== undefined ? [{ category, id }] : [],
    ),
    registry,
  )
  const units = new Set<string>(),
    prefixes = new Set<string>()
  /**
   * Collect base unit and prefix IDs required by an expression in the clipboard selection.
   * @param expression - Unit factors to inspect, if present.
   */
  const addExpression = (expression: UnitExpression | undefined) => {
    for (const factor of expression ?? []) {
      units.add(factor.baseUnitId)
      if (factor.prefixId !== undefined) prefixes.add(factor.prefixId)
    }
  }
  for (const port of resources) {
    addExpression(
      port.unit ??
        (port.category !== undefined && port.id !== undefined
          ? defaultResourceUnit(port.category, port.id)
          : undefined),
    )
    addExpression(port.displayUnit)
    if (port.category !== undefined && port.id !== undefined) units.add('s')
    if (port.time_base === 'rate_per_tick') units.add('tick')
  }
  // gtEuPerTick reads EU/tick and gtOverclocker converts seconds/ticks, even when ports use other expressions.
  if (
    nodes.some(node => node.type === 'recipeNode' && node.data.recipe_type_id === 'gt_electric')
  ) {
    units.add('EU')
    units.add('tick')
    units.add('s')
  }
  for (const category of Object.values(declarations.categories))
    addExpression(legacyUnit(category.base_unit))
  for (const override of Object.values(declarations.overrides))
    if (override.unit_override !== undefined) addExpression(legacyUnit(override.unit_override))
  const roots = { units: [...units], prefixes: [...prefixes] }
  for (const id of units) {
    const definition = environment.definitions.find(item => item.id === id)
    if (!definition) throw new Error(`Unknown unit: ${id}`)
    addExpression(definition.derived)
  }
  for (const id of prefixes)
    if (!environment.prefixes.some(item => item.id === id)) throw new Error(`Unknown prefix: ${id}`)
  const requiredEnvironment: UnitSnapshot = {
    ticksPerSecond: environment.ticksPerSecond,
    definitions: environment.definitions.filter(definition => units.has(definition.id)),
    prefixes: environment.prefixes.filter(prefix => prefixes.has(prefix.id)),
  }
  return { roots, registry: declarations, environment: requiredEnvironment }
}
