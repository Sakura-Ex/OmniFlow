import { createMachineInstallationProjector, buildStartupChecklist } from '../installation'
import { computeCapexList } from '../capEx'
import type { LPResponse } from '@/common/types/lp'
import type { CalculateResponse, CalculationNodeResult, NetSummary } from '@/common/types/api'
import type { CompiledNetwork } from '../networkCompiler'

/**
 * Map the verified vector using the exact compiled model and origin table.
 * @param model - Original compiled snapshot.
 * @param response - Validated solver response.
 * @returns Internal view with gross boundary summaries.
 */
export function mapCalculationResult(
  model: CompiledNetwork,
  response: LPResponse,
): CalculateResponse {
  const nodeResultsById = new Map<string, CalculationNodeResult>()
  const inputs: Record<string, number> = {},
    outputs: Record<string, number> = {},
    spills: Record<string, number> = {}
  const nets: NetSummary[] = model.nets.map(net => ({
    id: net.id,
    resourceId: net.resourceId,
    portKeys: net.ports,
    source: 0,
    delivery: 0,
    spill: 0,
  }))
  if (response.solution) {
    const { values, feasibility } = response.solution
    const origins = model.provenance.variables
    const columnCount = model.request.variables.length
    if (values.length !== columnCount)
      throw new Error(
        `Solution vector has ${values.length} values for ${columnCount} compiled columns`,
      )
    const valueAt = (column: number) => {
      const value =
        Number.isInteger(column) &&
        column >= 0 &&
        column < columnCount &&
        Object.hasOwn(values, column)
          ? values[column]
          : undefined
      if (value === undefined) throw new Error(`Solution value is missing at column ${column}`)
      return value
    }
    const netById = new Map(nets.map(net => [net.id, net]))
    const portByKey = new Map(model.ports.map(port => [port.key, port]))
    const projectInstallation = createMachineInstallationProjector(model, feasibility)
    // Response validation binds column order to the compiled variables.
    for (const index of values.keys()) {
      const value = valueAt(index)
      const origin = Object.hasOwn(origins, index) ? origins[index] : undefined
      if (origin === undefined)
        throw new Error(`Compiled variable origin is missing at column ${index}`)
      if (origin.kind === 'operation' && origin.nodeId) {
        nodeResultsById.set(origin.nodeId, projectInstallation(origin.nodeId, value, index))
      }
      const { kind, netId } = origin
      if (kind !== 'source' && kind !== 'delivery' && kind !== 'spill') continue
      const net = netId === undefined ? undefined : netById.get(netId)
      if (!net) throw new Error('Boundary variable has no compiled Net origin')
      net[kind] += value
      const aggregate = kind === 'source' ? inputs : kind === 'delivery' ? outputs : spills
      aggregate[net.resourceId] = (aggregate[net.resourceId] ?? 0) + value
      for (const key of origin.portKeys) {
        const port = portByKey.get(key)
        if (port === undefined) throw new Error(`Boundary variable has no compiled port: ${key}`)
        if (port.variable !== index) continue
        const node = nodeResultsById.get(port.nodeId) ?? { actual_amounts: {} }
        node.actual_amounts = { ...node.actual_amounts, [port.portId]: value }
        nodeResultsById.set(port.nodeId, node)
      }
    }
    for (const port of model.ports) {
      if (port.semantics === 'state') continue
      const throughput =
        port.constant + (port.variable === null ? 0 : port.coefficient * valueAt(port.variable))
      const result = nodeResultsById.get(port.nodeId) ?? {}
      result.port_throughputs = { ...result.port_throughputs, [port.portId]: throughput }
      nodeResultsById.set(port.nodeId, result)
    }
  }
  const nodeResults = Object.fromEntries(nodeResultsById)
  const bom = response.solution
    ? computeCapexList(model.recipes, nodeResults, model.environment)
    : {}
  const startup = response.solution
    ? buildStartupChecklist(model, nodeResults, model.recipeDefinitions)
    : undefined
  return {
    bom,
    startup,
    status: response.status,
    node_results: nodeResults,
    system_inputs: inputs,
    system_outputs: outputs,
    system_spills: spills,
    net_summaries: nets,
    message:
      response.status === 'limit_reached' && response.solution
        ? '已验证可行方案；达到求解限制，尚未证明最优。'
        : response.diagnostics.map(issue => issue.message).join('\n'),
    has_verified_solution: Boolean(response.solution),
    errors: response.diagnostics.map(issue => {
      const origin = issue.row_id
        ? model.provenance.rows[issue.row_id]
        : issue.variable_id
          ? model.provenance.variables[
              model.request.variables.findIndex(variable => variable.id === issue.variable_id)
            ]
          : undefined
      return {
        node_id: origin?.nodeId,
        path: origin?.portKeys ?? issue.path,
        code: issue.code,
        message: issue.message,
      }
    }),
  }
}
