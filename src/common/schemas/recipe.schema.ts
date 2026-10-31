import type { RecipeNodeData } from '@/common/types/recipe'
import { z } from 'zod'
import { ResourceSchema } from './resource.schema'

/** Zod schema for the data payload of a recipe node on the flow canvas, including modifiers and machine settings. */
export const RecipeNodeDataSchema = z.object({
  recipe_id: z.string(),
  machine_name: z.string(),
  system: z.string(),
  recipe_type_id: z.string(),
  recipe_type_parameters: z.record(z.string(), z.unknown()).optional(),
  recipe_type_utility_overrides: z.record(z.string(), ResourceSchema.partial()).optional(),
  duration_seconds: z.number().finite(),
  inputs: z.array(ResourceSchema),
  outputs: z.array(ResourceSchema),
  base_inputs: z.array(ResourceSchema).optional(),
  base_outputs: z.array(ResourceSchema).optional(),
  base_utility_inputs: z.array(ResourceSchema).optional(),
  base_utility_outputs: z.array(ResourceSchema).optional(),
  base_duration_seconds: z.number().finite().optional(),
  active_modifiers: z
    .array(
      z.object({
        instance_id: z.string(),
        definition_id: z.string(),
        uiState: z.record(z.string(), z.unknown()),
      }),
    )
    .optional(),
  recipe_type_configuration: z.record(z.string(), z.unknown()).optional(),
  mode: z.enum(['limit', 'auto']).optional(),
  manual_machines: z.number().finite().optional(),
  machines_exact: z.number().finite().optional(),
  machines_actual: z.number().finite().optional(),
  utilization: z.number().finite().optional(),
  is_implemented: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()),
})

/** Validate a complete internal projection without rewriting its order or optional extension fields.
 * @param input - Reconstructed recipe data requiring validation.
 */
export function assertRecipeNodeData(input: unknown): asserts input is RecipeNodeData {
  RecipeNodeDataSchema.parse(input)
}

/** Return a checked reconstruction input while retaining its exact property order.
 * @param input - Reconstructed recipe data requiring validation.
 * @returns The validated original recipe object.
 */
export function requireRecipeNodeData(input: unknown): RecipeNodeData {
  assertRecipeNodeData(input)
  return input
}
