import { z } from 'zod'
import type { Node, Edge } from 'reactflow'
import type { RecipeNodeData, ActiveModifier } from '@/common/types/recipe'
import type { Resource, UtilityOverrides } from '@/common/types/resource'
import { DEFAULT_UNIT_SNAPSHOT, defaultResourceUnit } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { emptyNetworkConfiguration } from '@/common/schemas/network.schema'
import { identityRecord, NodeIdentitySchema } from '@/common/schemas/nodeIdentity.schema'
import { stripCalculationResults } from '@/common/utils/calculationState'
import {
  DEFAULT_RESOURCE_CATEGORIES,
  DEFAULT_OVERRIDES,
} from '@/features/resource-registry/registry.defaults'
import { deriveRecipeTypeUtilities, getRecipeTypeDefinition } from '@/data/recipeTypes'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'
import { getModifierById } from '@/features/modifier/modifier.registry'
import { createDefaultModifierState } from '@/features/modifier/modifier.state'
import {
  validateCanvasDocument,
  readCanvasDocument,
  encodeCanvasDocument,
  type ParsedCanvasDocument,
} from '@/features/file-io/canvasDocument'

const resource = z
  .object({
    id: z.string().min(1),
    category: z.string().min(1),
    amount: z.number().finite().nonnegative(),
    time_base: z.enum(['per_cycle', 'rate_per_tick', 'rate_per_sec']).optional(),
    consumable: z.boolean().optional(),
    probability: z.number().min(0).max(1).optional(),
    routing_mode: z.enum(['wired', 'global']).optional(),
    routing_locked: z.boolean().optional(),
    is_utility: z.boolean().optional(),
    is_utility_output: z.boolean().optional(),
    utility_type: z.string().optional(),
    amount_mutable: z.boolean().optional(),
    _uid: z.string().optional(),
  })
  .strict()
const modifier = z
  .object({
    instance_id: z.string().min(1),
    definition_id: z.string().min(1),
    uiState: z.record(z.string(), z.unknown()),
  })
  .strict()
const recipe = z
  .object({
    recipe_id: z.string(),
    machine_name: z.string(),
    system: z.string(),
    archetype_id: z.enum(['custom_generic', 'gt_electric', 'fluid_networked']).optional(),
    duration_seconds: z.number().finite().nonnegative(),
    inputs: z.array(resource),
    outputs: z.array(resource),
    base_inputs: z.array(resource).optional(),
    base_outputs: z.array(resource).optional(),
    base_utility_inputs: z.array(resource).optional(),
    base_utility_outputs: z.array(resource).optional(),
    base_duration_seconds: z.number().finite().nonnegative().optional(),
    active_modifiers: z.union([z.array(modifier), z.array(z.string())]).optional(),
    modifier_states: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    hardware_specs: z.record(z.string(), z.unknown()).optional(),
    mode: z.enum(['auto', 'limit']).optional(),
    manual_machines: z.number().finite().nonnegative().optional(),
    is_implemented: z.boolean().optional(),
    metadata: z.record(z.string(), z.unknown()),
    machines_exact: z.number().optional(),
    machines_actual: z.number().optional(),
    utilization: z.number().optional(),
  })
  .strict()
const node = z
  .object({
    id: NodeIdentitySchema,
    type: z.enum(['recipeNode', 'sourceNode', 'targetNode']),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }),
    data: z.record(z.string(), z.unknown()),
    parentNode: NodeIdentitySchema.optional(),
  })
  .passthrough()
const edge = z
  .object({
    id: z.string().min(1),
    source: NodeIdentitySchema,
    target: NodeIdentitySchema,
    sourceHandle: z.string().nullable().optional(),
    targetHandle: z.string().nullable().optional(),
  })
  .passthrough()
const mainDocument = z
  .object({
    version: z.literal(2),
    ui: z.object({ nodes: z.array(node), edges: z.array(edge) }).strict(),
    domain: z.object({ recipes: identityRecord(z.string(), recipe) }).strict(),
  })
  .strict()
/** Recipe declaration accepted by the main v2 compatibility importer. */
type MainRecipe = z.infer<typeof recipe>
/** Exact compatibility input accepted by this removable tool, outside the application contract. */
export type MainV2Document = z.infer<typeof mainDocument>

/** Assign deterministic node-local identities to main's independent declarations.
 * @param ports - main resources without persisted port IDs.
 * @param scope - Direction used to disambiguate repeated main _uid values.
 * @param used - Identities already assigned in this node.
 * @returns Current resources with explicit units and stable identities.
 */
function identify(
  ports: z.infer<typeof resource>[],
  scope: string,
  used = new Set<string>(),
): Resource[] {
  return ports.map((port, index) => {
    let id = port._uid || `${scope}:${index}`
    while (used.has(id)) id = `${scope}:${index}:${id}`
    used.add(id)
    if (!DEFAULT_RESOURCE_CATEGORIES.some(category => category.id === port.category))
      throw new Error(
        `Resource category ${port.category} has no saved unit registry in main v2; recover its original unit definition before conversion.`,
      )
    return {
      ...port,
      portId: id,
      unit: defaultResourceUnit(port.category, port.id),
      routing_mode: port.routing_mode ?? 'wired',
    }
  })
}

/** Convert main's saved recipe declarations before invoking current-only normalization.
 * @param input - A validated main recipe, never an intermediate development format.
 * @returns Explicit current recipeType, quantities, utilities, configuration and modifiers.
 */
function convertRecipe(input: MainRecipe): RecipeNodeData {
  const typeId =
    input.archetype_id ??
    (input.system === 'gregtech'
      ? 'gt_electric'
      : input.system === 'thermal'
        ? 'fluid_networked'
        : 'custom_generic')
  const definition = getRecipeTypeDefinition(typeId),
    metadata = { ...input.metadata }
  const parameters: Record<string, unknown> = {}
  if (typeId === 'gt_electric' && metadata.eu_per_tick !== undefined) {
    parameters.eu_per_tick = metadata.eu_per_tick
    delete metadata.eu_per_tick
  }
  const parsedParameters = definition.parseParameters(parameters)
  const rawInputs = input.base_inputs?.length ? input.base_inputs : input.inputs
  const rawOutputs = input.base_outputs?.length ? input.base_outputs : input.outputs
  const defaults = deriveRecipeTypeUtilities(typeId, parsedParameters)
  const used = new Set<string>()
  const overrides: Record<string, UtilityOverrides> = {}
  /** Match generated utility ports to legacy resource entries. */
  const utilities = (
    generated: Resource[],
    existing: z.infer<typeof resource>[],
    direction: string,
  ): Resource[] => {
    const consumed = new Set<z.infer<typeof resource>>()
    const ports = generated.map(port => {
      const candidates = existing.filter(
        candidate => candidate.category === port.category && candidate.id === port.id,
      )
      if (candidates.length > 1)
        throw new Error(`Ambiguous main fixed utility ${port.utility_type}`)
      const original = candidates[0]
      if (original) consumed.add(original)
      const legacy = original
        ? identify([original], direction, used)[0]
        : identify(
            [{ id: port.id, category: port.category, amount: port.amount, _uid: port._uid }],
            direction,
            used,
          )[0]
      const key = port._uid!,
        fields: UtilityOverrides = {}
      const editable = new Set(
        definition.fixed_utilities[key.slice('utility-'.length)].editable_fields ?? [],
      )
      for (const field of ['amount', 'unit', 'time_base', 'routing_mode'] as const) {
        const value = field === 'unit' ? legacy.unit : original?.[field]
        if (value === undefined || JSON.stringify(value) === JSON.stringify(port[field])) continue
        if (!editable.has(field))
          throw new Error(
            `Main utility ${key}.${field} cannot be represented by the current recipe type`,
          )
        Object.assign(fields, { [field]: value })
      }
      if (Object.keys(fields).length) overrides[key] = fields
      return { ...port, ...fields, portId: legacy.portId }
    })
    return [
      ...ports,
      ...identify(
        existing.filter(port => !consumed.has(port)),
        direction,
        used,
      ),
    ]
  }
  // main generated fixed utilities from raw inputs before merging its saved utility arrays.
  const fixedInputIds = new Set(defaults.utilityInputs.map(port => `${port.category}:${port.id}`))
  const saved = input.base_utility_inputs ?? []
  const savedInputs = [
    ...saved,
    ...rawInputs.filter(
      port =>
        (port.is_utility || fixedInputIds.has(`${port.category}:${port.id}`)) &&
        !saved.some(existing => existing.category === port.category && existing.id === port.id),
    ),
  ]
  const baseInputs = identify(
    rawInputs.filter(port => !port.is_utility),
    'input',
    used,
  )
  const baseOutputs = identify(rawOutputs, 'output', used)
  const utilityInputs = utilities(defaults.utilityInputs, savedInputs, 'utility-input')
  const utilityOutputs = utilities(
    defaults.utilityOutputs,
    input.base_utility_outputs ?? [],
    'utility-output',
  )
  const active: ActiveModifier[] = (input.active_modifiers ?? []).map((entry, index) =>
    typeof entry === 'string'
      ? {
          instance_id: `main:${entry}:${index}`,
          definition_id: entry,
          uiState:
            input.modifier_states?.[String(index)] ??
            input.modifier_states?.[entry] ??
            createDefaultModifierState(entry),
        }
      : structuredClone(entry),
  )
  const ids = new Set(active.map(entry => entry.definition_id))
  for (const id of definition.default_modifiers)
    if (!ids.has(id))
      active.push({
        instance_id: `main-default:${id}`,
        definition_id: id,
        uiState: createDefaultModifierState(id),
      })
  for (const entry of active)
    if (!getModifierById(entry.definition_id))
      throw new Error(`Unknown main modifier: ${entry.definition_id}`)
  return ensureRecipeDataShape({
    recipe_id: input.recipe_id,
    machine_name: input.machine_name,
    system: input.system,
    recipe_type_id: typeId,
    recipe_type_parameters: parsedParameters,
    recipe_type_configuration: input.hardware_specs ?? {},
    recipe_type_utility_overrides: overrides,
    inputs: baseInputs,
    outputs: baseOutputs,
    base_inputs: baseInputs,
    base_outputs: baseOutputs,
    base_utility_inputs: utilityInputs,
    base_utility_outputs: utilityOutputs,
    duration_seconds: input.base_duration_seconds ?? input.duration_seconds,
    active_modifiers: active,
    mode: input.mode ?? 'auto',
    ...(input.manual_machines !== undefined && { manual_machines: input.manual_machines }),
    ...(input.is_implemented !== undefined && { is_implemented: input.is_implemented }),
    metadata,
  })
}

/** Convert only the actual main version-2 export, returning explicit semantic limitations.
 * @param input - Untrusted parsed export.
 * @returns Current compact file and mandatory migration warnings; no stores or files are changed.
 */
export function convertMainV2(input: unknown) {
  const parsed = mainDocument.parse(input)
  const warnings = [
    'main v2 did not save TPS, units or resource labels/registry. This conversion assumes the shipped default registry and 20 TPS; custom categories are rejected.',
    'Only visible Source/Target nodes become explicit boundaries. Legacy implicit Global/Void supply and automatic disposal are not recreated; inspect all boundaries before calculating.',
    'Main archetypes, modifier inputs and fixed utilities are revalidated by current definitions. Modifier API/solver behavior changed; old throughput, optimization and installation results are not preserved.',
    'Main target demand becomes a minimum delivery; maximize targets use reference-rate normalization. Recipe limit becomes a fixed installation plan; review these changed calculation semantics.',
  ]
  const recipes: Record<string, RecipeNodeData> = {}
  const nodes: Node[] = parsed.ui.nodes.map(item => {
    const cleaned = stripCalculationResults(item.data)
    if (item.type === 'recipeNode') {
      const original = parsed.domain.recipes[item.id]
      if (!original) throw new Error(`Missing main authoritative recipe: ${item.id}`)
      recipes[item.id] = convertRecipe(original)
      return { ...item, data: recipes[item.id] }
    }
    const mode = cleaned.mode ?? (item.type === 'sourceNode' ? 'infinite' : 'maximize')
    if (item.type === 'sourceNode') z.enum(['limit', 'infinite']).parse(mode)
    else z.enum(['demand', 'maximize', 'overflow']).parse(mode)
    return {
      ...item,
      data: {
        ...cleaned,
        mode,
        ports: identify(z.array(resource).parse(cleaned.ports ?? []), 'endpoint'),
      },
    }
  })
  if (
    Object.keys(parsed.domain.recipes).some(
      id => !nodes.some(item => item.type === 'recipeNode' && item.id === id),
    )
  )
    throw new Error('Main export contains orphan recipe records; resolve them before conversion')
  const ports = nodes.flatMap(item => {
    if (item.type === 'recipeNode') {
      const data = recipes[item.id]
      return (
        [
          ['input', [...(data.base_inputs ?? []), ...(data.base_utility_inputs ?? [])]],
          ['output', [...(data.base_outputs ?? []), ...(data.base_utility_outputs ?? [])]],
        ] as const
      ).flatMap(([direction, resources]) =>
        resources.map(port => ({
          nodeId: item.id,
          portId: port.portId!,
          direction,
          resourceId: `${port.category}:${port.id}`,
        })),
      )
    }
    return (item.data.ports as Resource[]).map(port => ({
      nodeId: item.id,
      portId: port.portId!,
      direction: item.type === 'sourceNode' ? ('output' as const) : ('input' as const),
      resourceId: `${port.category}:${port.id}`,
    }))
  })
  const edges = migrateMainEdgePorts(parsed.ui.edges as Edge[], ports, warnings)
  const environment = structuredClone(DEFAULT_UNIT_SNAPSHOT),
    units = new UnitSystem(environment)
  const configuration = emptyNetworkConfiguration()
  for (const item of nodes)
    if (item.type !== 'recipeNode')
      for (const port of item.data.ports as Resource[]) {
        const amount = units.toRate(port.amount, port.unit!, port.time_base ?? 'rate_per_sec', 1)
        const boundary =
          item.type === 'sourceNode'
            ? { kind: 'source' as const, capacity: item.data.mode === 'infinite' ? null : amount }
            : item.data.mode === 'overflow'
              ? { kind: 'spill' as const, capacity: null }
              : {
                  kind: 'delivery' as const,
                  mode:
                    item.data.mode === 'maximize' ? ('maximize' as const) : ('at_least' as const),
                  amount: item.data.mode === 'maximize' ? 0 : amount,
                  capacity: null,
                  ...(item.data.mode === 'maximize'
                    ? { objective: { priority: 0, weight: 1, scale: amount > 0 ? amount : 1 } }
                    : {}),
                }
        configuration.ports[JSON.stringify([item.id, port.portId])] = {
          scopeId: 'document',
          busId: 'default',
          semantics: { kind: 'flow' },
          boundary,
        }
      }
  const editor = {
    environment,
    networkConfiguration: configuration,
    registry: {
      categories: Object.fromEntries(
        DEFAULT_RESOURCE_CATEGORIES.map(category => [category.id, structuredClone(category)]),
      ),
      overrides: structuredClone(DEFAULT_OVERRIDES),
      entries: {},
    },
    ui: { nodes, edges, groups: [] },
    domain: { recipes },
  } as ParsedCanvasDocument
  const validated = validateCanvasDocument(editor)
  const document = encodeCanvasDocument(validated.document)
  readCanvasDocument(document)
  return { document, warnings: [...warnings, ...validated.warnings] }
}

/** Upgrade only uniquely resolved main resource handles, retaining ambiguous edges for repair.
 * @param edges - Main resource-handle connections.
 * @param ports - Current persistent identities of the converted declarations.
 * @param warnings - Located manual-repair warnings produced by conversion.
 * @returns Edges with persistent handles or explicit unresolved-edge metadata.
 */
function migrateMainEdgePorts(
  edges: Edge[],
  ports: Array<{
    nodeId: string
    portId: string
    direction: 'input' | 'output'
    resourceId: string
  }>,
  warnings: string[],
): Edge[] {
  return edges.map(item => {
    const issues: string[] = []
    /** Resolve one legacy edge endpoint against the converted port inventory. */
    const resolve = (
      nodeId: string,
      handle: string | null | undefined,
      direction: 'input' | 'output',
    ) => {
      const candidates = ports.filter(
        port => port.nodeId === nodeId && port.direction === direction,
      )
      const matches = candidates.filter(port => port.resourceId === handle)
      if (matches.length === 1) return matches[0].portId
      issues.push(`${nodeId}/${handle}: ${matches.length ? 'ambiguous' : 'missing'} port`)
      return handle
    }
    const sourceHandle = resolve(item.source, item.sourceHandle, 'output'),
      targetHandle = resolve(item.target, item.targetHandle, 'input')
    if (issues.length) warnings.push(`Edge ${item.id} requires manual repair: ${issues.join('; ')}`)
    return {
      ...item,
      sourceHandle,
      targetHandle,
      data: issues.length ? { portIssue: issues.join('; ') } : undefined,
    }
  })
}
