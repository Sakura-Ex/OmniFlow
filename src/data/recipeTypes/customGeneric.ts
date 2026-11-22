import type { RecipeTypeDefinition } from '@/common/types/resource'
import { z } from 'zod'

export const customGenericRecipeType: RecipeTypeDefinition = {
  id: 'custom_generic',
  version: 1,
  /**
   * Validate and parse parameters for the custom generic recipe type.
   * @param parameters - Raw parameter data.
   * @returns An empty parameter object.
   * @throws ZodError if the input is missing or contains any fields.
   */
  parseParameters: parameters => z.object({}).strict().parse(parameters),
  name: '通用自定义配方类型',
  fixed_utilities: {},
  default_modifiers: [],
}
