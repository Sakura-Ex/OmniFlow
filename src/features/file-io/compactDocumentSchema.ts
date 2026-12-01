import { z } from 'zod'
import { ResourceSchema, ResourceCategorySchema } from '@/common/schemas/resource.schema'
import { UnitSnapshotSchema } from '@/common/schemas/units.schema'
import { NetworkConfigurationSchema } from '@/common/schemas/network.schema'
import { identityRecord, NodeIdentitySchema } from '@/common/schemas/nodeIdentity.schema'
import { NODE_DISPLAY_MODES } from '@/common/types/nodeDisplay'
import { NodeGroupSchema } from '@/features/canvas/nodeGroups'

const identity = z
  .string()
  .min(1)
  .refine(value => value.trim().length > 0, 'Identity must not be blank')
const category = z
  .object({
    id: ResourceCategorySchema,
    displayName: z.string(),
    base_unit: z.string(),
    themeColor: z.string(),
    preferred_time_base: z.enum(['per_cycle', 'rate_per_tick', 'rate_per_sec']),
  })
  .strict()
/** Full registry for the reconstructed editing document. */
export const ExpandedRegistrySchema = z.object({
  categories: z.record(ResourceCategorySchema, category),
  overrides: z.record(z.string(), z.object({ unit_override: z.string().optional() }).strict()),
  entries: z.record(
    z.string(),
    z.object({ fullId: z.string(), displayName: z.string().optional() }).strict(),
  ),
})
const definitionPort = ResourceSchema.omit({
  portId: true,
  _uid: true,
  is_utility: true,
  is_utility_output: true,
}).strict()
const persistedPort = definitionPort.extend({ portId: identity }).strict()
const utilityOverride = ResourceSchema.pick({
  amount: true,
  unit: true,
  displayUnit: true,
  time_base: true,
  routing_mode: true,
  scaling: true,
  probability: true,
  consumable: true,
  occupancy_basis: true,
})
  .partial()
  .strict()
const recipeDefinition = z
  .object({
    recipe_type_id: identity,
    recipe_type_parameters: z.record(z.string(), z.unknown()),
    duration_seconds: z.number(),
    inputs: z.array(definitionPort),
    outputs: z.array(definitionPort),
    utility_inputs: z.array(definitionPort),
    utility_outputs: z.array(definitionPort),
  })
  .strict()
const recipeInstance = z
  .object({
    definition: identity,
    recipe_id: z.string(),
    machine_name: z.string(),
    system: z.string(),
    metadata: z.record(z.string(), z.unknown()),
    portIds: z
      .object({
        inputs: z.array(identity),
        outputs: z.array(identity),
        utility_inputs: z.array(identity),
        utility_outputs: z.array(identity),
        fixed: z.record(z.string(), identity),
      })
      .strict(),
    recipe_type_configuration: z.record(z.string(), z.unknown()),
    recipe_type_utility_overrides: z.record(z.string(), utilityOverride),
    active_modifiers: z.array(
      z
        .object({
          instance_id: identity,
          definition_id: identity,
          uiState: z.record(z.string(), z.unknown()),
        })
        .strict(),
    ),
    mode: z.enum(['auto', 'limit']),
    manual_machines: z.number().optional(),
    is_implemented: z.boolean().optional(),
  })
  .strict()
const nodeBase = {
  id: NodeIdentitySchema,
  position: z.object({ x: z.number(), y: z.number() }).strict(),
  draggable: z.boolean().optional(),
  hidden: z.boolean().optional(),
  parentNode: NodeIdentitySchema.optional(),
  extent: z
    .union([
      z.literal('parent'),
      z.tuple([z.tuple([z.number(), z.number()]), z.tuple([z.number(), z.number()])]),
    ])
    .optional(),
  expandParent: z.boolean().optional(),
  zIndex: z.number().optional(),
  selectable: z.boolean().optional(),
  connectable: z.boolean().optional(),
  deletable: z.boolean().optional(),
  style: z.record(z.string(), z.unknown()).optional(),
  className: z.string().optional(),
}
/**
 * Use the supplied mode validator for the compact endpoint schema.
 * @param mode - Schema describing the endpoint's allowed modes.
 * @returns A strict schema for persisted endpoint data.
 */
const endpoint = (mode: z.ZodType) =>
  z
    .object({
      ports: z.array(persistedPort),
      mode,
      is_virtual: z.boolean().optional(),
      label: z.string().optional(),
    })
    .strict()
const node = z.discriminatedUnion('type', [
  z.object({ ...nodeBase, type: z.literal('recipeNode'), data: z.object({}).strict() }).strict(),
  z
    .object({
      ...nodeBase,
      type: z.literal('sourceNode'),
      data: endpoint(z.enum(['limit', 'infinite'])),
    })
    .strict(),
  z
    .object({
      ...nodeBase,
      type: z.literal('targetNode'),
      data: endpoint(z.enum(['demand', 'maximize', 'overflow'])),
    })
    .strict(),
  z
    .object({
      ...nodeBase,
      type: z.literal('splitterNode'),
      data: z
        .object({
          input: persistedPort,
          outputs: z.array(persistedPort.extend({ ratio: z.number().nonnegative() })),
          capacity: z.number().nonnegative().nullable(),
        })
        .strict(),
    })
    .strict(),
])
const edge = z
  .object({
    id: identity,
    source: NodeIdentitySchema,
    target: NodeIdentitySchema,
    sourceHandle: z.string().nullable().optional(),
    targetHandle: z.string().nullable().optional(),
    type: z.string().optional(),
    animated: z.boolean().optional(),
    hidden: z.boolean().optional(),
    className: z.string().optional(),
    markerStart: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    markerEnd: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    style: z.record(z.string(), z.unknown()).optional(),
    label: z.union([z.string(), z.number()]).optional(),
    data: z.object({ portIssue: z.string().optional() }).strict().optional(),
  })
  .strict()

/** Current compact file contract; older formats require the independent conversion tool. */
export const CANVAS_DOCUMENT_VERSION = '1.0.0' as const

/** Explicit membership keeps omitted built-ins deleted and custom unused entries intact. */
export const PersistedDocumentSchema = z
  .object({
    version: z.literal(CANVAS_DOCUMENT_VERSION),
    environment: z
      .object({
        ticksPerSecond: z.number().positive(),
        definitions: z.array(
          z.union([identity, UnitSnapshotSchema.shape.definitions.element.strict()]),
        ),
        prefixes: z.array(z.union([identity, UnitSnapshotSchema.shape.prefixes.element.strict()])),
      })
      .strict(),
    registry: z
      .object({
        categories: z.array(z.union([identity.and(ResourceCategorySchema), category])),
        overrides: ExpandedRegistrySchema.shape.overrides,
        entries: z.record(z.string(), z.object({ displayName: z.string().optional() }).strict()),
      })
      .strict(),
    networkConfiguration: NetworkConfigurationSchema,
    ui: z
      .object({
        nodes: z.array(node),
        edges: z.array(edge),
        groups: z.array(NodeGroupSchema),
        nodeDisplayMode: z.enum(NODE_DISPLAY_MODES).optional(),
      })
      .strict(),
    domain: z
      .object({
        definitions: identityRecord(z.string(), recipeDefinition),
        recipes: identityRecord(z.string(), recipeInstance),
      })
      .strict(),
  })
  .strict()

/** Compact JSON contract, distinct from fully expanded runtime documents. */
export type PersistedCanvasDocument = z.infer<typeof PersistedDocumentSchema>
