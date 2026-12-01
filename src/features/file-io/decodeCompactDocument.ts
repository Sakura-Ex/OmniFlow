import type { RecipeNodeData } from '@/common/types/recipe'
import type { Resource } from '@/common/types/resource'
import { UnitSystem } from '@/common/units/UnitSystem'
import {
  deriveRecipeTypeUtilities,
  getRecipeTypeDefinition,
  type FixedUtilityPort,
} from '@/data/recipeTypes'
import { getCompactBuiltinCatalog } from './compactBuiltinCatalog'
import { PersistedDocumentSchema, type PersistedCanvasDocument } from './compactDocumentSchema'

/** Recipe template whose ports are restored in definition order. */
type Definition = PersistedCanvasDocument['domain']['definitions'][string]

/** Resolve references without adding omitted built-ins or accepting duplicate identities.
 * @param values - Compact reference-or-declaration entries.
 * @param defaults - Built-in meanings for this format.
 * @returns Expanded definitions with the saved membership and order.
 */
function decodeBuiltins<T extends { id: string }>(
  values: readonly (string | T)[],
  defaults: readonly T[],
): T[] {
  const seen = new Set<string>()
  return values.map(value => {
    let resolved: T
    if (typeof value === 'string') {
      const builtin = defaults.find(base => base.id === value)
      if (!builtin) throw new Error(`Unknown built-in definition: ${value}`)
      resolved = builtin
    } else resolved = value
    if (seen.has(resolved.id)) throw new Error(`Duplicate definition: ${resolved.id}`)
    seen.add(resolved.id)
    return structuredClone(resolved)
  })
}

/** Expand compact inputs before existing semantic validation and atomic document replacement.
 * @param input - Untrusted current-format JSON.
 * @returns Expanded v7-shaped inputs for the common validation/reconstruction path.
 */
export function decodeCanvasDocument(input: unknown) {
  const saved = PersistedDocumentSchema.parse(input)
  const catalog = getCompactBuiltinCatalog()
  const defaults = new UnitSystem({
    ...catalog.environment,
    ticksPerSecond: saved.environment.ticksPerSecond,
  }).snapshot
  const environment = {
    ticksPerSecond: saved.environment.ticksPerSecond,
    definitions: decodeBuiltins(saved.environment.definitions, defaults.definitions),
    prefixes: decodeBuiltins(saved.environment.prefixes, defaults.prefixes),
  }
  const categories = decodeBuiltins(saved.registry.categories, catalog.categories)
  const recipes: Record<string, RecipeNodeData> = {}
  const recipeNodes = new Set(
    saved.ui.nodes.filter(node => node.type === 'recipeNode').map(node => node.id),
  )
  for (const id of recipeNodes)
    if (!Object.hasOwn(saved.domain.recipes, id)) throw new Error(`Missing recipe: ${id}`)
  for (const [id, instance] of Object.entries(saved.domain.recipes)) {
    if (!recipeNodes.has(id)) throw new Error(`Recipe has no node: ${id}`)
    const definition = Object.hasOwn(saved.domain.definitions, instance.definition)
      ? saved.domain.definitions[instance.definition]
      : undefined
    if (!definition) throw new Error(`Missing recipe definition: ${instance.definition}`)
    if (
      new Set(instance.active_modifiers.map(modifier => modifier.instance_id)).size !==
      instance.active_modifiers.length
    )
      throw new Error(`Duplicate modifier instance identity: ${id}`)
    const type = getRecipeTypeDefinition(definition.recipe_type_id)
    if (
      type.default_modifiers.some(
        required =>
          !instance.active_modifiers.some(modifier => modifier.definition_id === required),
      )
    )
      throw new Error(`Missing required modifier: ${id}`)
    /**
     * Assign saved IDs to ports in template order and mark utility ports.
     * @param ports - Template ports to restore.
     * @param ids - Persisted IDs in the same order.
     * @param utility - Whether to mark the restored ports as utility ports.
     * @returns The ports with restored identities.
     * @throws Error when the number of ports and IDs differs.
     */
    const attach = (ports: Definition['inputs'], ids: string[], utility = false): Resource[] => {
      if (ports.length !== ids.length) throw new Error(`Port identity count mismatch: ${id}`)
      return ports.map((port, index) => ({
        ...port,
        portId: ids[index],
        ...(utility && { is_utility: true }),
      }))
    }
    const fixed = deriveRecipeTypeUtilities(
      definition.recipe_type_id,
      definition.recipe_type_parameters,
    )
    const fixedKeys = [...fixed.utilityInputs, ...fixed.utilityOutputs].map(port => port._uid)
    if (
      fixedKeys.length !== Object.keys(instance.portIds.fixed).length ||
      fixedKeys.some(key => !Object.hasOwn(instance.portIds.fixed, key))
    )
      throw new Error(`Fixed port identity mismatch: ${id}`)
    /**
     * Reapply per-instance overrides and identities to generated utility ports.
     * @param ports - Utility ports produced by the recipe type.
     * @returns The generated ports with their saved overrides and IDs.
     */
    const fixedPorts = (ports: FixedUtilityPort[]) =>
      ports.map(port => ({
        ...port,
        ...instance.recipe_type_utility_overrides[port._uid],
        portId: instance.portIds.fixed[port._uid],
      }))
    const inputs = attach(definition.inputs, instance.portIds.inputs),
      outputs = attach(definition.outputs, instance.portIds.outputs)
    recipes[id] = {
      recipe_id: instance.recipe_id,
      machine_name: instance.machine_name,
      system: instance.system,
      metadata: instance.metadata,
      recipe_type_id: definition.recipe_type_id,
      recipe_type_parameters: definition.recipe_type_parameters,
      recipe_type_configuration: instance.recipe_type_configuration,
      recipe_type_utility_overrides: instance.recipe_type_utility_overrides,
      duration_seconds: definition.duration_seconds,
      base_duration_seconds: definition.duration_seconds,
      inputs,
      outputs,
      base_inputs: inputs,
      base_outputs: outputs,
      base_utility_inputs: [
        ...fixedPorts(fixed.utilityInputs),
        ...attach(definition.utility_inputs, instance.portIds.utility_inputs, true),
      ],
      base_utility_outputs: [
        ...fixedPorts(fixed.utilityOutputs),
        ...attach(definition.utility_outputs, instance.portIds.utility_outputs, true),
      ],
      active_modifiers: instance.active_modifiers,
      mode: instance.mode,
      manual_machines: instance.manual_machines,
      is_implemented: instance.is_implemented,
    }
  }
  const usedDefinitions = new Set(
    Object.values(saved.domain.recipes).map(recipe => recipe.definition),
  )
  if (Object.keys(saved.domain.definitions).some(id => !usedDefinitions.has(id)))
    throw new Error('Unused recipe definition')
  return {
    environment,
    registry: {
      categories: Object.fromEntries(categories.map(category => [category.id, category])),
      overrides: saved.registry.overrides,
      entries: Object.fromEntries(
        Object.entries(saved.registry.entries).map(([id, entry]) => [id, { fullId: id, ...entry }]),
      ),
    },
    networkConfiguration: saved.networkConfiguration,
    ui: { ...saved.ui, nodes: saved.ui.nodes, edges: saved.ui.edges },
    domain: { recipes },
  }
}
