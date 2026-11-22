import { buildResourceId, validateResourceRegistryIdentity } from '@/common/utils/resourceId'
import { z } from 'zod'

import type { RecipeNodeData } from '@/common/types/recipe'
import type { Resource } from '@/common/types/resource'
import { ResourceSchema, ResourceCategorySchema } from '@/common/schemas/resource.schema'
import { UnitSnapshotSchema } from '@/common/schemas/units.schema'
import { NetworkConfigurationSchema } from '@/common/schemas/network.schema'
import { identityRecord, NodeIdentitySchema } from '@/common/schemas/nodeIdentity.schema'
import { NODE_DISPLAY_MODES } from '@/common/types/nodeDisplay'
import { defaultResourceUnit, legacyUnit } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { documentKey } from '@/common/utils/saveBaseline'
import { validateRecipeResourceCategories } from '@/common/utils/recipeResources'
import { identifyPorts } from '@/common/utils/ports'
import {
  deriveRecipeTypeUtilities,
  getRecipeTypeDefinition,
  type FixedUtilityPort,
} from '@/data/recipeTypes'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'
import { getCompactBuiltinCatalog } from './compactBuiltinCatalog'
import { NodeGroupSchema } from '@/features/canvas/nodeGroups'
import type { ParsedCanvasDocument } from './canvasDocument'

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
/** Shared immutable recipe inputs. */
type Definition = z.infer<typeof recipeDefinition>
/** Per-node identities and editable settings. */
type Instance = z.infer<typeof recipeInstance>

const portFields = [
  'category',
  'id',
  'amount',
  'unit',
  'displayUnit',
  'occupancy_basis',
  'scaling',
  'time_base',
  'consumable',
  'probability',
  'routing_mode',
  'routing_locked',
  'utility_type',
  'amount_mutable',
] as const

/** Resolve omitted units against the captured document, never the receiving workspace.
 * @param port - Editable port.
 * @param document - Owning environment and registry.
 * @returns Its authoritative amount unit.
 */
function portUnit(port: Resource, document: ParsedCanvasDocument) {
  const label =
    document.registry.overrides[buildResourceId(port.category, port.id)]?.unit_override ??
    document.registry.categories[port.category]?.base_unit
  return port.unit ?? (label ? legacyUnit(label) : defaultResourceUnit(port.category, port.id))
}

/** Persist only declared port inputs; identity belongs to each node instance.
 * @param port - Editable port.
 * @param document - Captured document.
 * @returns Whitelisted port content with resolved units.
 */
function encodePort(
  port: Resource,
  document: ParsedCanvasDocument,
): z.infer<typeof definitionPort> {
  return {
    ...Object.fromEntries(
      portFields.filter(key => port[key] !== undefined).map(key => [key, port[key]]),
    ),
    unit: portUnit(port, document),
  } as z.infer<typeof definitionPort>
}

/** Reference exact shipped definitions while retaining custom objects and original membership/order.
 * @param values - Complete captured definitions, including unused custom values.
 * @param defaults - Built-in meanings for this format.
 * @returns Compact reference-or-declaration entries.
 */
function encodeBuiltins<T extends { id: string }>(
  values: readonly T[],
  defaults: readonly T[],
): (string | T)[] {
  return values.map(value =>
    defaults.some(base => base.id === value.id && documentKey(base) === documentKey(value))
      ? value.id
      : value,
  )
}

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

/** Convert an expanded snapshot to the shared save/export/clipboard representation.
 * Capture is also used during synchronous store transactions, so only recipes belonging
 * to existing nodes are visited. Full reference validation occurs at the save boundary.
 * @param document - Expanded authoritative inputs.
 * @returns Independent compact snapshot, without solver or UI runtime fields.
 */
export function encodeCanvasDocument(document: ParsedCanvasDocument): PersistedCanvasDocument {
  validateResourceRegistryIdentity(document.registry)
  for (const [id, recipe] of Object.entries(document.domain.recipes)) {
    validateRecipeResourceCategories(recipe, `domain.recipes[${JSON.stringify(id)}]`)
  }
  const definitions: Record<string, Definition> = {}
  const recipes: Record<string, Instance> = {}
  const keys = new Map<string, string>()
  for (const node of document.ui.nodes) {
    NodeIdentitySchema.parse(node.id)
    if (node.type !== 'recipeNode') continue
    const raw = document.domain.recipes[node.id]
    if (!raw) continue // A replacement temporarily unmounts/clears different stores separately.
    const recipe = ensureRecipeDataShape(raw)
    const fixed = deriveRecipeTypeUtilities(recipe.recipe_type_id, recipe.recipe_type_parameters)
    const fixedKeys = new Set(
      [...fixed.utilityInputs, ...fixed.utilityOutputs].map(port => port._uid),
    )
    /**
     * Check whether a utility port must be saved separately from generated ports.
     * @param port - Utility port in the recipe.
     * @returns Whether the port has no known generated utility key.
     */
    const isCustomUtility = (port: Resource) => port._uid === undefined || !fixedKeys.has(port._uid)
    const utilityInputs = recipe.base_utility_inputs.filter(isCustomUtility)
    const utilityOutputs = recipe.base_utility_outputs.filter(isCustomUtility)
    const inputs = recipe.base_inputs,
      outputs = recipe.base_outputs
    const definition: Definition = {
      recipe_type_id: recipe.recipe_type_id,
      recipe_type_parameters: recipe.recipe_type_parameters,
      duration_seconds: recipe.base_duration_seconds,
      inputs: inputs.map(port => encodePort(port, document)),
      outputs: outputs.map(port => encodePort(port, document)),
      utility_inputs: utilityInputs.map(port => encodePort(port, document)),
      utility_outputs: utilityOutputs.map(port => encodePort(port, document)),
    }
    const key = documentKey(definition)
    let reference = keys.get(key)
    if (!reference) {
      reference = `d${keys.size}`
      keys.set(key, reference)
      definitions[reference] = definition
    }
    const metadata = { ...recipe.metadata }
    delete metadata._calculated_preview
    recipes[node.id] = {
      definition: reference,
      recipe_id: recipe.recipe_id,
      machine_name: recipe.machine_name,
      system: recipe.system,
      metadata,
      portIds: {
        inputs: inputs.map(port => port.portId),
        outputs: outputs.map(port => port.portId),
        utility_inputs: utilityInputs.map(port => port.portId),
        utility_outputs: utilityOutputs.map(port => port.portId),
        fixed: Object.fromEntries(
          [...recipe.base_utility_inputs, ...recipe.base_utility_outputs].flatMap(
            ({ _uid, portId }): [string, string][] =>
              _uid !== undefined && fixedKeys.has(_uid) ? [[_uid, portId]] : [],
          ),
        ),
      },
      recipe_type_configuration: recipe.recipe_type_configuration,
      recipe_type_utility_overrides: (recipe.recipe_type_utility_overrides ??
        {}) as Instance['recipe_type_utility_overrides'],
      active_modifiers: recipe.active_modifiers,
      mode: recipe.mode ?? 'auto',
      ...(recipe.manual_machines !== undefined && { manual_machines: recipe.manual_machines }),
      ...(recipe.is_implemented !== undefined && { is_implemented: recipe.is_implemented }),
    }
  }
  const nodes = document.ui.nodes.map(node => {
    const options = [
      'draggable',
      'hidden',
      'parentNode',
      'extent',
      'expandParent',
      'zIndex',
      'selectable',
      'connectable',
      'deletable',
      'style',
      'className',
    ] as const
    const base = {
      id: node.id,
      type: node.type,
      position: node.position,
      ...Object.fromEntries(
        options.filter(key => node[key] !== undefined).map(key => [key, node[key]]),
      ),
    }
    if (node.type === 'recipeNode') return { ...base, data: {} }
    if (node.type === 'splitterNode') {
      const [input, ...outputs] = identifyPorts([node.data.input, ...node.data.outputs], 'splitter')
      return {
        ...base,
        data: {
          capacity: node.data.capacity,
          input: { ...encodePort(input, document), portId: input.portId },
          outputs: outputs.map(output => ({
            ...encodePort(output, document),
            portId: output.portId,
            ratio: output.ratio,
          })),
        },
      }
    }
    const ports = identifyPorts((node.data.ports ?? []) as Resource[], 'endpoint')
    return {
      ...base,
      data: {
        mode: node.data.mode ?? (node.type === 'sourceNode' ? 'infinite' : 'maximize'),
        ...(node.data.is_virtual !== undefined && { is_virtual: node.data.is_virtual }),
        ...(node.data.label !== undefined && { label: node.data.label }),
        ports: ports.map(port => ({ ...encodePort(port, document), portId: port.portId })),
      },
    }
  }) as PersistedCanvasDocument['ui']['nodes']
  const edges = document.ui.edges.map(edge => {
    const keys = [
      'id',
      'source',
      'target',
      'sourceHandle',
      'targetHandle',
      'type',
      'animated',
      'hidden',
      'className',
      'markerStart',
      'markerEnd',
      'style',
      'label',
    ] as const
    const data = edge.data?.portIssue ? { portIssue: edge.data.portIssue } : undefined
    return {
      ...Object.fromEntries(
        keys.filter(key => edge[key] !== undefined).map(key => [key, edge[key]]),
      ),
      ...(data && { data }),
    }
  }) as PersistedCanvasDocument['ui']['edges']
  // Tick is environment-dependent even when its declaration is otherwise built in.
  const environment = new UnitSystem(document.environment).snapshot
  const catalog = getCompactBuiltinCatalog()
  const builtins = new UnitSystem({
    ...catalog.environment,
    ticksPerSecond: environment.ticksPerSecond,
  }).snapshot
  return structuredClone({
    version: CANVAS_DOCUMENT_VERSION,
    environment: {
      ticksPerSecond: environment.ticksPerSecond,
      definitions: encodeBuiltins(environment.definitions, builtins.definitions),
      prefixes: encodeBuiltins(environment.prefixes, builtins.prefixes),
    },
    registry: {
      categories: encodeBuiltins(Object.values(document.registry.categories), catalog.categories),
      overrides: document.registry.overrides,
      entries: Object.fromEntries(
        Object.entries(document.registry.entries).map(([id, entry]) => [
          id,
          entry.displayName === undefined ? {} : { displayName: entry.displayName },
        ]),
      ),
    },
    networkConfiguration: document.networkConfiguration,
    ui: {
      nodes,
      edges,
      groups: document.ui.groups ?? [],
      nodeDisplayMode: document.ui.nodeDisplayMode,
    },
    domain: { definitions, recipes },
  }) as PersistedCanvasDocument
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
