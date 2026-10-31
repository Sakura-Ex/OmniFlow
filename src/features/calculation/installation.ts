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
 * @param response - Validated response with unique feasibility row identities.
 * @returns Project operating equivalents and an operation column into installation quantities.
 */
export function createMachineInstallationProjector(
  model: CompiledNetwork,
  response: LPResponse,
): (value: number, column: number) => CalculationNodeResult {
  const evidence = response.solution!.feasibility
  const residuals = new Map(evidence.row_residuals.map(row => [row.row_id, row]))
  const incidentEntries = new Map<number, Array<{ rowId: string; value: number }>>()
  for (const kind of ['equalities', 'inequalities'] as const) {
    const matrix = model.request[kind]
    for (const entry of matrix.entries) {
      const column = entry.col
      const entries = incidentEntries.get(column) ?? []
      entries.push({ rowId: matrix.row_ids[entry.row]!, value: entry.value })
      incidentEntries.set(column, entries)
    }
  }
  return (value, column) => {
    const nodeId = model.provenance.variables[column]!.nodeId!
    const limits = resolveMachineLimits(
      nodeId,
      model.recipeDefinitions[nodeId]!,
      model.configuration.machines[nodeId],
    )
    const fixed = limits.installed
    let recommended = 0
    if (value > 0) {
      const nearest = Math.round(value)
      const delta = Math.abs(value - nearest)
      const bound = evidence.bound_slacks[column]
      const safe =
        delta <= (bound?.tolerance ?? 0) &&
        (incidentEntries.get(column) ?? []).every(entry => {
          const row = residuals.get(entry.rowId)
          // Keep multiplication and the inclusive comparison: division changes
          // floating-point decisions at the verified tolerance boundary.
          return row !== undefined && Math.abs(entry.value) * delta <= row.tolerance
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
  const portsByNet = new Map<string, CompiledNetwork['ports']>()
  for (const port of model.ports) {
    const members = portsByNet.get(port.netId) ?? []
    members.push(port)
    portsByNet.set(port.netId, members)
  }
  for (const net of model.nets.filter(net => net.semantics === 'flow')) {
    const ports = portsByNet
      .get(net.id)!
      .filter(port => active.has(port.nodeId) && port.coefficient > 0)
    for (const producer of ports.filter(port => port.direction === 'output'))
      for (const consumer of ports.filter(port => port.direction === 'input'))
        adjacency.get(producer.nodeId)!.add(consumer.nodeId)
  }
  const cycles = stronglyConnectedComponents(adjacency)
    .filter(members => members.length > 1 || adjacency.get(members[0])!.has(members[0]))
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
