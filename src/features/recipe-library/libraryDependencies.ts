import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { UnitExpression, UnitSnapshot } from '@/common/types/units'
import { flattenRecipeResources } from '@/common/utils/recipeResources'
import { previewModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { selectResourceRegistry } from '@/features/resource-registry/resourceDependencies'

/** Resolve only definitions that affect this recipe, including generated ports.
 * @param recipe - Validated library template.
 * @param environment - Source definition environment.
 * @param registry - Source resource declarations.
 * @returns Dependency closure and whether tick frequency affects this recipe.
 */
export function recipeLibraryDependencies(
  recipe: RecipeNodeData,
  environment: UnitSnapshot,
  registry: RecipeLibraryEntry['registry'],
) {
  const payload = previewModifierPipeline(recipe, environment)
  const ports = [
    ...flattenRecipeResources(recipe),
    ...payload.final_ports.map(item => item.port),
    ...payload.bom_occupancy.map(item => item.resource),
  ]
  const units = new Set<string>(['s']),
    prefixes = new Set<string>()
  /**
   * Collect the base units and prefixes referenced by a library unit expression.
   * @param expression - Unit factors to inspect, if present.
   */
  const addExpression = (expression?: UnitExpression) => {
    for (const factor of expression ?? []) {
      units.add(factor.baseUnitId)
      if (factor.prefixId) prefixes.add(factor.prefixId)
    }
  }
  for (const port of ports) {
    addExpression(port.unit)
    addExpression(port.displayUnit)
    if (port.time_base === 'rate_per_tick') units.add('tick')
  }
  const requiredRegistry = selectResourceRegistry(ports, registry)
  const { categories, overrides } = requiredRegistry
  for (const label of [
    ...Object.values(categories).map(category => category.base_unit),
    ...Object.values(overrides).map(override => override.unit_override),
  ]) {
    const definition = environment.definitions.find(
      item => item.id === label || item.symbol === label,
    )
    if (definition) units.add(definition.id)
  }
  // Adding dependencies while iterating a Set visits them exactly once.
  for (const id of units)
    addExpression(environment.definitions.find(definition => definition.id === id)?.derived)
  const usesTicks = units.has('tick')
  return {
    usesTicks,
    environment: {
      ticksPerSecond: usesTicks ? environment.ticksPerSecond : 20,
      definitions: environment.definitions.filter(definition => units.has(definition.id)),
      prefixes: environment.prefixes.filter(prefix => prefixes.has(prefix.id)),
    },
    registry: requiredRegistry,
  }
}
