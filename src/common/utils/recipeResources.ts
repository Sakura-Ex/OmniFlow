import type { RecipeNodeData } from '@/common/types/recipe'
import { assertResourceCategory } from './resourceId'
import type { Resource } from '@/common/types/resource'

/**
 * Collect all resources (inputs, outputs, utilities) from a recipe into a flat array.
 * @param recipe - An object with optional resource arrays on four port categories.
 * @param recipe.base_inputs
 * @param recipe.base_outputs
 * @param recipe.base_utility_inputs
 * @param recipe.base_utility_outputs
 * @returns A flat array of all resources referenced by the recipe.
 */
export function flattenRecipeResources(recipe: {
  base_inputs?: Resource[]
  base_outputs?: Resource[]
  base_utility_inputs?: Resource[]
  base_utility_outputs?: Resource[]
}): Resource[] {
  return [
    ...(recipe.base_inputs ?? []),
    ...(recipe.base_outputs ?? []),
    ...(recipe.base_utility_inputs ?? []),
    ...(recipe.base_utility_outputs ?? []),
  ]
}

/** Reject ambiguous categories in every original field before normalization or dependency selection.
 * @param recipe - Complete editing or persisted recipe.
 * @param path - Owning recipe location for diagnostics.
 */
export function validateRecipeResourceCategories(recipe: RecipeNodeData, path = 'recipe'): void {
  for (const group of [
    'inputs',
    'outputs',
    'base_inputs',
    'base_outputs',
    'base_utility_inputs',
    'base_utility_outputs',
  ] as const) {
    for (const [index, port] of (recipe[group] ?? []).entries())
      assertResourceCategory(port.category, `${path}.${group}[${index}].category`)
  }
  for (const [id, override] of Object.entries(recipe.recipe_type_utility_overrides ?? {})) {
    if ('category' in override && typeof override.category === 'string')
      assertResourceCategory(
        override.category,
        `${path}.recipe_type_utility_overrides[${JSON.stringify(id)}].category`,
      )
  }
}
