import { buildResourceId, validateResourceRegistryIdentity } from '@/common/utils/resourceId'
import type { Resource } from '@/common/types/resource'
import { NodeIdentitySchema } from '@/common/schemas/nodeIdentity.schema'
import { defaultResourceUnit, legacyUnit } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { documentKey } from '@/common/utils/saveBaseline'
import { validateRecipeResourceCategories } from '@/common/utils/recipeResources'
import { identifyPorts } from '@/common/utils/ports'
import { deriveRecipeTypeUtilities } from '@/data/recipeTypes'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'
import { getCompactBuiltinCatalog } from './compactBuiltinCatalog'
import type { ParsedCanvasDocument } from './canvasDocument'
import { CANVAS_DOCUMENT_VERSION, type PersistedCanvasDocument } from './compactDocumentSchema'

export {
  CANVAS_DOCUMENT_VERSION,
  ExpandedRegistrySchema,
  PersistedDocumentSchema,
  type PersistedCanvasDocument,
} from './compactDocumentSchema'
export { decodeCanvasDocument } from './decodeCompactDocument'

/** Whole-recipe definition shared by instances in the compact document. */
type Definition = PersistedCanvasDocument['domain']['definitions'][string]
/** Per-node identities and editable settings. */
type Instance = PersistedCanvasDocument['domain']['recipes'][string]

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

/** Persist only declared port inputs; identity belongs to each node instance.
 * @param port - Editable port.
 * @param document - Captured document.
 * @returns Whitelisted port content with resolved units.
 */
function encodePort(
  port: Resource,
  document: Pick<ParsedCanvasDocument, 'registry'>,
): Definition['inputs'][number] {
  const label =
    document.registry.overrides[buildResourceId(port.category, port.id)]?.unit_override ??
    document.registry.categories[port.category]?.base_unit
  return {
    ...Object.fromEntries(
      portFields.filter(key => port[key] !== undefined).map(key => [key, port[key]]),
    ),
    unit: port.unit ?? (label ? legacyUnit(label) : defaultResourceUnit(port.category, port.id)),
  } as Definition['inputs'][number]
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

/** An expanded snapshot can omit groups when passed directly to the encoder. */
type EncodableDocument = Omit<ParsedCanvasDocument, 'ui'> & {
  ui: Omit<ParsedCanvasDocument['ui'], 'groups'> & {
    groups?: ParsedCanvasDocument['ui']['groups'] | null
  }
}

/** Convert an expanded snapshot to the shared save/export/clipboard representation.
 * Capture is also used during synchronous store transactions, so only recipes belonging
 * to existing nodes are visited. Full reference validation occurs at the save boundary.
 * @param document - Expanded authoritative inputs.
 * @param visitRecipe - Optionally consume each canonical instance alongside its resolved definition.
 * @returns Independent compact snapshot, without solver or UI runtime fields.
 */
export function encodeCanvasDocument(
  document: EncodableDocument,
  visitRecipe?: (
    id: string,
    instance: Omit<Instance, 'definition'>,
    definition: Definition,
  ) => void,
): PersistedCanvasDocument {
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
    const definition: Definition = {
      recipe_type_id: recipe.recipe_type_id,
      recipe_type_parameters: recipe.recipe_type_parameters,
      duration_seconds: recipe.base_duration_seconds,
      inputs: recipe.base_inputs.map(port => encodePort(port, document)),
      outputs: recipe.base_outputs.map(port => encodePort(port, document)),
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
    const instance: Omit<Instance, 'definition'> = {
      recipe_id: recipe.recipe_id,
      machine_name: recipe.machine_name,
      system: recipe.system,
      metadata,
      portIds: {
        inputs: recipe.base_inputs.map(port => port.portId),
        outputs: recipe.base_outputs.map(port => port.portId),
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
    recipes[node.id] = { definition: reference, ...instance }
    visitRecipe?.(node.id, instance, definition)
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
  const environment = UnitSystem.from(document.environment).snapshot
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
