import { buildResourceId } from '@/common/utils/resourceId'
import { compareCodeUnits } from '@/common/utils/compareCodeUnits'
import { stronglyConnectedComponents } from '@/common/utils/stronglyConnectedComponents'
import type { CompiledNetwork } from './networkCompiler'
import type { LPResponse } from '@/common/types/lp'
import type { CalculationNodeResult, StartupChecklist } from '@/common/types/api'
import type { RecipeNodeData } from '@/common/types/recipe'
import { UnitSystem, finite } from '@/common/units/UnitSystem'
import { canonicalOccupancyQuantity } from './capEx'
import { resolveMachineLimits } from './machineLimits'

/** Prepare installation projection once for one captured model and verified solution.
 * @param model - Original compiled model and captured machine policy.
 * @param evidence - Verified feasibility evidence with unique row identities.
 * @returns Project a recipe node's verified operating value and column into installation quantities.
 */
export function createMachineInstallationProjector(
  model: CompiledNetwork,
  evidence: NonNullable<LPResponse['solution']>['feasibility'],
): (nodeId: string, value: number, column: number) => CalculationNodeResult {
  const residuals = new Map(evidence.row_residuals.map(row => [row.row_id, row]))
  const incidentEntries = new Map<
    number,
    Array<{ residual: (typeof evidence.row_residuals)[number] | undefined; value: number }>
  >()
  for (const kind of ['equalities', 'inequalities'] as const) {
    const matrix = model.request[kind]
    const rowResiduals = matrix.row_ids.map(rowId => residuals.get(rowId))
    for (const entry of matrix.entries) {
      const column = entry.col
      const entries = incidentEntries.get(column) ?? []
      entries.push({ residual: rowResiduals[entry.row], value: entry.value })
      incidentEntries.set(column, entries)
    }
  }
  return (nodeId, value, column) => {
    const recipe = Object.hasOwn(model.recipeDefinitions, nodeId)
      ? model.recipeDefinitions[nodeId]
      : undefined
    if (recipe === undefined) throw new Error(`Missing compiled recipe for operation: ${nodeId}`)
    const limits = resolveMachineLimits(nodeId, recipe, model.configuration.machines[nodeId])
    const fixed = limits.installed
    let recommended = 0
    if (value > 0) {
      const nearest = Math.round(value)
      const delta = Math.abs(value - nearest)
      const bound = evidence.bound_slacks[column]
      const safe =
        delta <= (bound?.tolerance ?? 0) &&
        (incidentEntries.get(column) ?? []).every(({ residual, value: coefficient }) => {
          // Keep multiplication and the inclusive comparison: division changes
          // floating-point decisions at the verified tolerance boundary.
          return residual !== undefined && Math.abs(coefficient) * delta <= residual.tolerance
        })
      recommended = Math.max(0, safe ? nearest : Math.ceil(value))
    }
    const planned = fixed ?? recommended
    const existing = limits.existing ?? null
    return {
      operating_equivalent: value,
      recommended_installed: recommended,
      fixed_installed: fixed,
      planned_installed: planned,
      existing_installed: existing,
      additional_installed: existing === null ? null : Math.max(0, planned - existing),
      utilization: value <= 0 || planned <= 0 ? null : value / planned,
    }
  }
}

/** Inspect active material cycles without claiming dynamic startup feasibility.
 * @param model - Final ports, operating variables and recipe evidence.
 * @param results - Verified operation and installation presentation.
 * @param recipes - Original fixed startup declarations.
 * @returns Separate startup checklist requiring user confirmation.
 */
export function buildStartupChecklist(
  model: CompiledNetwork,
  results: Record<string, CalculationNodeResult>,
  recipes: Record<string, RecipeNodeData>,
): StartupChecklist {
  const active = new Set(
    model.provenance.variables.flatMap(origin =>
      origin.nodeId &&
      (origin.kind === 'operation'
        ? (results[origin.nodeId]?.operating_equivalent ?? 0) > 0
        : origin.kind === 'splitter' &&
          model.ports.some(
            port =>
              port.nodeId === origin.nodeId &&
              port.direction === 'input' &&
              (results[origin.nodeId]?.port_throughputs?.[port.portId] ?? 0) > 0,
          ))
        ? [origin.nodeId]
        : [],
    ),
  )
  const adjacency = new Map([...active].map(id => [id, new Set<string>()]))
  const flowNetIds = new Set(model.nets.filter(net => net.semantics === 'flow').map(net => net.id))
  const portsByNet = new Map<string, CompiledNetwork['ports']>()
  for (const port of model.ports) {
    if (flowNetIds.has(port.netId) && port.coefficient > 0) {
      const members = portsByNet.get(port.netId) ?? []
      members.push(port)
      portsByNet.set(port.netId, members)
    }
  }
  for (const ports of portsByNet.values()) {
    const consumers = ports.filter(port => port.direction === 'input' && active.has(port.nodeId))
    for (const producer of ports.filter(port => port.direction === 'output')) {
      const targets = adjacency.get(producer.nodeId)
      if (targets === undefined) continue
      for (const consumer of consumers) targets.add(consumer.nodeId)
    }
  }
  const selfLoops = new Set<string>()
  for (const [nodeId, targets] of adjacency) {
    if (targets.has(nodeId)) selfLoops.add(nodeId)
  }
  const cycles = stronglyConnectedComponents(adjacency)
    .filter(members => members.length > 1 || selfLoops.has(members[0]))
    .map(members => members.sort(compareCodeUnits))
    .sort((a, b) => compareCodeUnits(a[0], b[0]))
  const units = new UnitSystem(model.environment)
  const catalysts = Object.entries(model.recipes).flatMap(([nodeId, payload]) =>
    active.has(nodeId)
      ? payload.bom_occupancy.map(entry => {
          const resource = entry.resource
          // The compiled entry already includes per-slot modifier effects. Startup is
          // kept per node/declaration, while BOM separately aggregates global needs.
          const { canonicalAmount } = canonicalOccupancyQuantity(entry, units)
          return {
            nodeId,
            resourceId: buildResourceId(resource.category, resource.id),
            canonicalAmount: finite(
              canonicalAmount *
                (resource.occupancy_basis === 'global'
                  ? 1
                  : (results[nodeId]?.planned_installed ?? 0)),
            ),
          }
        })
      : [],
  )
  const preheat = Object.entries(recipes).flatMap(([nodeId, recipe]) =>
    active.has(nodeId) &&
    typeof recipe.metadata.startup_requirement === 'string' &&
    recipe.metadata.startup_requirement.trim()
      ? [{ nodeId, requirement: recipe.metadata.startup_requirement }]
      : [],
  )
  return { status: 'needs_confirmation', catalysts, cycles, preheat }
}
