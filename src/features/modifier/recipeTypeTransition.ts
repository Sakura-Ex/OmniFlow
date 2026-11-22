import type { RecipeNodeData } from '@/common/types/recipe'
import { getRecipeTypeDefinition } from '@/data/recipeTypes'
import { getModifierById } from './modifier.registry'
import { ensureRecipeDataShape } from './modifier.normalize'

/** Change recipeType through the same pure transition for editor and store callers.
 * @param input - Current recipe, including uncommitted editor values.
 * @param recipeTypeId - Explicit target definition.
 * @returns Validated recipe with target defaults and compatible user additions.
 */
export function changeRecipeType(input: RecipeNodeData, recipeTypeId: string): RecipeNodeData {
  const current = ensureRecipeDataShape(input)
  if (current.recipe_type_id === recipeTypeId) return current
  const target = getRecipeTypeDefinition(recipeTypeId)
  const previous = getRecipeTypeDefinition(current.recipe_type_id)
  const oldUtilities = new Set(Object.keys(previous.fixed_utilities).map(key => `utility-${key}`))
  /**
   * Keep utility ports that were added independently of the previous recipe type.
   * @param port - Utility port to inspect.
   * @returns Whether the port key falls outside the old type's generated utilities.
   */
  const retainUtility = (port: NonNullable<RecipeNodeData['base_utility_inputs']>[number]) =>
    !oldUtilities.has(port._uid ?? '')
  return ensureRecipeDataShape({
    ...current,
    recipe_type_id: target.id,
    recipe_type_parameters: {},
    recipe_type_configuration: {},
    recipe_type_utility_overrides: {},
    base_utility_inputs: current.base_utility_inputs?.filter(retainUtility),
    base_utility_outputs: current.base_utility_outputs?.filter(retainUtility),
    active_modifiers: current.active_modifiers?.filter(instance => {
      const definition = getModifierById(instance.definition_id)
      const compatible = definition?.compatible_recipe_types
      return (
        !previous.default_modifiers.includes(instance.definition_id) &&
        (!compatible?.length || compatible.includes(target.id))
      )
    }),
  })
}
