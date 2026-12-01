import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { ResourceEntry } from '@/common/types/registry'
import type { UnitExpression, UnitSnapshot } from '@/common/types/units'
import type { NetworkConfiguration } from '@/common/schemas/network.schema'
import type { CompiledNetwork } from '@/features/calculation/networkCompiler'
import { defaultResourceUnit } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { flattenRecipeResources } from '@/common/utils/recipeResources'
import { buildResourceId } from '@/common/utils/resourceId'
import { deliveryResources, type DeliveryResource } from './resultSummary'

/** Display metadata owned by the accepted result, not by a mounted panel. */
export type ResultEvidence = {
  origin?: { requestId: string; documentRevision: number; compilerFingerprint: string }
  environment: UnitSnapshot
  recipes: Record<string, Pick<RecipeNodeData, 'machine_name' | 'system'>>
  resources: Record<
    string,
    { name?: string; unit?: UnitExpression; occupancyUnit?: UnitExpression; global: boolean }
  >
  targets: DeliveryResource[]
  netKinds: Record<string, 'flow' | 'capacity' | 'state'>
}

/** Capture display metadata before a compiled request leaves the client.
 * @param model - Immutable model used for this exact solve.
 * @param entries - Resource labels at request time.
 * @returns Detached evidence retained with an accepted result.
 */
export function compiledResultEvidence(
  model: CompiledNetwork,
  entries: Record<string, ResourceEntry>,
): ResultEvidence {
  const units = new UnitSystem(model.environment)
  const resources: ResultEvidence['resources'] = {}
  const targetKeys = new Set(
    model.provenance.variables
      .filter(origin => origin.kind === 'delivery')
      .flatMap(origin => origin.portKeys),
  )
  const targets = new Map<string, DeliveryResource>()
  for (const port of model.ports) {
    const unit =
      port.port.displayUnit ??
      port.port.unit ??
      defaultResourceUnit(port.port.category, port.port.id)
    const current = resources[port.resourceId]
    const resource = {
      ...current,
      name: entries[port.resourceId]?.displayName,
      unit: current?.unit ?? unit,
      global: current?.global || port.port.routing_mode === 'global',
    }
    if (targetKeys.has(port.key) && !targets.has(port.resourceId)) {
      targets.set(port.resourceId, { resourceId: port.resourceId, unit })
      resource.unit = unit
    }
    resources[port.resourceId] = resource
  }
  for (const recipe of Object.values(model.recipes))
    for (const { resource } of recipe.bom_occupancy) {
      const id = buildResourceId(resource.category, resource.id)
      const sourceUnit = resource.unit ?? defaultResourceUnit(resource.category, resource.id)
      let occupancyUnit = sourceUnit
      if (resource.displayUnit) {
        try {
          units.expression(sourceUnit).conversionScale(units.expression(resource.displayUnit))
          occupancyUnit = resource.displayUnit
        } catch {
          /* A throughput display unit cannot describe installed occupancy. */
        }
      }
      resources[id] = {
        ...resources[id],
        name: entries[id]?.displayName,
        occupancyUnit,
        global: resources[id]?.global ?? false,
      }
    }
  return structuredClone({
    origin: {
      requestId: model.request.request_id,
      documentRevision: model.request.document_revision,
      compilerFingerprint: model.request.compiler_fingerprint,
    },
    environment: model.environment,
    recipes: Object.fromEntries(
      Object.entries(model.recipeDefinitions).map(([id, recipe]) => [
        id,
        { machine_name: recipe.machine_name, system: recipe.system },
      ]),
    ),
    resources,
    targets: [...targets.values()],
    netKinds: Object.fromEntries(model.nets.map(net => [net.id, net.semantics])),
  })
}

/** Capture current document labels for empty-state presentation and direct result producers.
 * @param nodes - Current nodes.
 * @param recipes - Authoritative recipes.
 * @param configuration - Explicit delivery policies.
 * @param environment - Current units.
 * @param entries - Current labels.
 * @returns Detached metadata; production solves use compiledResultEvidence instead.
 */
export function documentResultEvidence(
  nodes: Node[],
  recipes: Record<string, RecipeNodeData>,
  configuration: NetworkConfiguration,
  environment: UnitSnapshot,
  entries: Record<string, ResourceEntry>,
): ResultEvidence {
  const resources: ResultEvidence['resources'] = {}
  for (const node of nodes) {
    const recipe = recipes[node.id]
    const ports =
      node.type === 'recipeNode' && recipe
        ? flattenRecipeResources(recipe)
        : node.type === 'sourceNode' || node.type === 'targetNode'
          ? (node.data.ports ?? [])
          : []
    for (const port of ports) {
      const id = buildResourceId(port.category, port.id)
      resources[id] ??= {
        name: entries[id]?.displayName,
        unit: port.displayUnit ?? port.unit,
        global: port.routing_mode === 'global',
      }
    }
  }
  return structuredClone({
    environment,
    recipes: Object.fromEntries(
      Object.entries(recipes).map(([id, recipe]) => [
        id,
        { machine_name: recipe.machine_name, system: recipe.system },
      ]),
    ),
    resources,
    targets: deliveryResources(nodes, recipes, configuration),
    netKinds: {},
  })
}
