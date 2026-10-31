import { z } from 'zod'
import { RecipeNodeDataSchema } from './recipe.schema'
import { ResourceSchema } from './resource.schema'
import { SplitterNodeDataSchema } from './splitter.schema'

const endpoint = z.object({
  ports: z.array(ResourceSchema).optional(),
  is_virtual: z.boolean().optional(),
  label: z.string().optional(),
})

export const SourceNodeDataSchema = endpoint
  .extend({ mode: z.enum(['limit', 'infinite']).optional() })
  .strict()
export const TargetNodeDataSchema = endpoint
  .extend({ mode: z.enum(['demand', 'maximize', 'overflow']).optional() })
  .strict()

const graphNodeBase = z
  .object({
    id: z.string().refine(id => id.trim().length > 0),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }),
  })
  .passthrough()

/** Each kind owns its payload parsing, including splitter ratio normalization. */
export const GraphNodeSchema = z.discriminatedUnion('type', [
  graphNodeBase.extend({
    type: z.literal('recipeNode'),
    data: RecipeNodeDataSchema.partial().extend({ label: z.string().optional() }).strict(),
  }),
  graphNodeBase.extend({ type: z.literal('sourceNode'), data: SourceNodeDataSchema }),
  graphNodeBase.extend({ type: z.literal('targetNode'), data: TargetNodeDataSchema }),
  graphNodeBase.extend({ type: z.literal('splitterNode'), data: SplitterNodeDataSchema }),
])
