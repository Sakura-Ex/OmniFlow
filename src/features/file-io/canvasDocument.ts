import { buildResourceId, validateResourceRegistryIdentity } from '@/common/utils/resourceId'
import { NodeGroupSchema, validateNodeGroups, type NodeGroup } from '@/features/canvas/nodeGroups'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { errorMessage } from '@/common/utils/errorMessage'
import {
  NetworkConfigurationSchema,
  type NetworkConfiguration,
} from '@/common/schemas/network.schema'
import { identityRecord, NodeIdentitySchema } from '@/common/schemas/nodeIdentity.schema'
import { SplitterNodeDataSchema } from '@/common/schemas/splitter.schema'
import { SourceNodeDataSchema, TargetNodeDataSchema } from '@/common/schemas/graphNode.schema'
import { z } from 'zod'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { Resource } from '@/common/types/resource'
import type { ResourceCategoryDef, ResourceEntry, UnitOverride } from '@/common/types/registry'
import type { UnitSnapshot } from '@/common/types/units'
import { NODE_DISPLAY_MODES, type NodeDisplayMode } from '@/common/types/nodeDisplay'
import { UnitSnapshotSchema } from '@/common/schemas/units.schema'
import { RecipeNodeDataSchema } from '@/common/schemas/recipe.schema'
import { ResourceSchema } from '@/common/schemas/resource.schema'
import { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit, legacyUnit } from '@/common/units/defaults'
import { normalizeGraph } from '@/features/canvas/graphDocument'
import { validateModifierInstances } from '@/features/modifier/modifier.validation'
import { decodeCanvasDocument, ExpandedRegistrySchema } from './compactDocument'
export {
  CANVAS_DOCUMENT_VERSION,
  encodeCanvasDocument,
  type PersistedCanvasDocument,
} from './compactDocument'

/** Fully reconstructed editing inputs, separate from the persisted compact representation. */
export interface ParsedCanvasDocument {
  networkConfiguration: NetworkConfiguration
  environment: UnitSnapshot
  registry: {
    categories: Record<string, ResourceCategoryDef>
    overrides: Record<string, UnitOverride>
    entries: Record<string, ResourceEntry>
  }
  ui: {
    nodes: Node[]
    edges: Edge<{ portIssue?: string }>[]
    nodeDisplayMode?: NodeDisplayMode
    groups: NodeGroup[]
  }
  domain: { recipes: Record<string, RecipeNodeData> }
}

/** Graph fields carried through the expanded document reader. */
type NormalizedGraph = ReturnType<typeof normalizeGraph>

/** Successful document reconstruction includes normalized recipes and endpoint ports. */
export interface NormalizedCanvasDocument extends ParsedCanvasDocument {
  ui: Omit<ParsedCanvasDocument['ui'], 'nodes'> & Pick<NormalizedGraph, 'nodes'>
  domain: Pick<NormalizedGraph, 'recipes'>
}

/** Collect retained repair details in file order, including warnings for unresolved edges.
 * @param edges - Validated file edges.
 * @returns Validated edges with their original repair details.
 */
export function edgeRepairWarnings(edges: ParsedCanvasDocument['ui']['edges']) {
  return edges.flatMap(edge =>
    edge.data?.portIssue ? [{ edge, detail: edge.data.portIssue }] : [],
  )
}

const IdentitySchema = z.string().refine(id => id.trim().length > 0, 'Identity must not be blank')
const NodeSchema = z
  .object({
    id: NodeIdentitySchema,
    type: z.enum(['recipeNode', 'sourceNode', 'targetNode', 'splitterNode']),
    position: z.object({ x: z.number(), y: z.number() }),
    data: z.record(z.string(), z.unknown()),
    parentNode: NodeIdentitySchema.optional(),
  })
  .loose()
const EdgeSchema = z
  .object({
    id: IdentitySchema,
    source: NodeIdentitySchema,
    target: NodeIdentitySchema,
    sourceHandle: z.string().nullable().optional(),
    targetHandle: z.string().nullable().optional(),
    data: z.object({ portIssue: z.string().optional() }).loose().optional(),
  })
  .loose()
const DocumentSchema = z
  .object({
    networkConfiguration: NetworkConfigurationSchema,
    environment: UnitSnapshotSchema,
    registry: ExpandedRegistrySchema,
    ui: z.object({
      nodes: z.array(NodeSchema),
      edges: z.array(EdgeSchema),
      nodeDisplayMode: z.enum(NODE_DISPLAY_MODES).optional(),
      groups: z.array(NodeGroupSchema),
    }),
    domain: z.object({ recipes: identityRecord(z.string(), RecipeNodeDataSchema) }),
  })
  .strict()
  .superRefine((document, context) => {
    for (const group of ['nodes', 'edges'] as const) {
      const seen = new Set<string>()
      document.ui[group].forEach((item, index) => {
        if (seen.has(item.id))
          context.addIssue({
            code: 'custom',
            message: 'Duplicate graph identity',
            path: ['ui', group, index, 'id'],
          })
        seen.add(item.id)
      })
    }
  })

/** Read only the current compact file format; conversion is a separate tool.
 * @param input - Untrusted current-format JSON.
 * @returns Validated independent editing inputs and current repair warnings.
 */
export function readCanvasDocument(input: unknown): {
  document: NormalizedCanvasDocument
  warnings: string[]
} {
  return validateCanvasDocument(decodeCanvasDocument(input))
}

/** Validate complete internal inputs without inferring historical fields or missing definitions.
 * @param input - Expanded current editing document, with explicit environment and registry.
 * @returns Independent inputs ready for an application document transaction.
 */
export function validateCanvasDocument(input: unknown): {
  document: NormalizedCanvasDocument
  warnings: string[]
} {
  const parsed = DocumentSchema.parse(input)
  const groups = validateNodeGroups(
    parsed.ui.groups,
    parsed.ui.nodes.map(node => node.id),
  )
  const registry = parsed.registry
  validateResourceRegistryIdentity(registry)
  const environment = structuredClone(parsed.environment) as UnitSnapshot
  const validatePort = <T extends Resource>(resource: T): T => {
    if (!resource.portId) throw new Error('Missing persisted port identity')
    const label =
      registry.overrides[buildResourceId(resource.category, resource.id)]?.unit_override ??
      registry.categories[resource.category]?.base_unit
    return {
      ...resource,
      unit:
        resource.unit ??
        (label ? legacyUnit(label) : defaultResourceUnit(resource.category, resource.id)),
    }
  }
  const recipes: Record<string, RecipeNodeData> = {}
  for (const [id, recipe] of Object.entries(parsed.domain.recipes)) {
    if (!recipe.recipe_type_id) throw new Error('Missing recipe type reference')
    recipes[id] = { ...recipe }
    for (const group of [
      'inputs',
      'outputs',
      'base_inputs',
      'base_outputs',
      'base_utility_inputs',
      'base_utility_outputs',
    ] as const) {
      if (recipes[id][group]) recipes[id][group] = recipes[id][group].map(validatePort)
    }
  }
  for (const [id, recipe] of Object.entries(recipes)) {
    try {
      validateModifierInstances(recipe.active_modifiers ?? [])
    } catch (cause) {
      throw new Error(`recipe ${JSON.stringify(id)}: ${errorMessage(cause)}`, { cause })
    }
  }
  const nodes = parsed.ui.nodes.map((node): Node => {
    if (node.type === 'splitterNode') {
      const data = SplitterNodeDataSchema.parse(stripCalculationResults(node.data))
      return {
        ...node,
        type: 'splitterNode',
        data: {
          ...data,
          input: validatePort(data.input),
          outputs: data.outputs.map(output => ({ ...validatePort(output), ratio: output.ratio })),
        },
      }
    }
    if (node.type === 'recipeNode') {
      const recipe = recipes[node.id]
      if (!recipe) throw new Error(`Missing recipe: ${node.id}`)
      return { ...node, type: 'recipeNode', data: recipe }
    }
    const ports = z.array(ResourceSchema).parse(node.data.ports).map(validatePort)
    if (node.type === 'sourceNode')
      return {
        ...node,
        type: 'sourceNode',
        data: { ...SourceNodeDataSchema.parse(node.data), ports },
      }
    return {
      ...node,
      type: 'targetNode',
      data: { ...TargetNodeDataSchema.parse(node.data), ports },
    }
  })
  const units = new UnitSystem(environment)
  const validateUnits = (port: Resource) => {
    const rate = units.rateQuantity(1, port.unit!, 'rate_per_sec', 1).unit
    if (port.displayUnit) units.expression(port.displayUnit).conversionScale(rate)
  }
  for (const recipe of Object.values(recipes)) {
    for (const group of [
      'inputs',
      'outputs',
      'base_inputs',
      'base_outputs',
      'base_utility_inputs',
      'base_utility_outputs',
    ] as const) {
      for (const port of recipe[group] ?? []) validateUnits(port)
    }
  }
  for (const node of nodes) {
    if (node.type === 'splitterNode')
      for (const port of [node.data.input, ...node.data.outputs]) validateUnits(port)
    // Endpoint ports have already passed the required array parse above.
    else if (node.type !== 'recipeNode') for (const port of node.data.ports!) validateUnits(port)
  }
  const graph = normalizeGraph(nodes, parsed.ui.edges, recipes)
  return {
    document: {
      networkConfiguration: parsed.networkConfiguration,
      environment: units.snapshot,
      registry,
      ui: {
        groups,
        nodes: graph.nodes,
        edges: graph.edges,
        nodeDisplayMode: parsed.ui.nodeDisplayMode,
      },
      domain: { recipes: graph.recipes },
    },
    warnings: edgeRepairWarnings(graph.edges).map(
      ({ edge, detail }) => `连线 ${edge.id} 待修复：${detail}`,
    ),
  }
}
