import { UnitSystem } from '@/common/units/UnitSystem'
import type { CompiledNetwork, NetworkCompileInput } from './networkCompiler'
import { compileNetwork } from './networkCompiler'
import type { ConstraintChange } from './constraintTrial'
import type { LPResponse } from '@/common/types/lp'
import { createMachineInstallationProjector } from './installation'
import { createSolutionValueReader } from './results/solutionValues'

/** Validate the dimensions before any compiled variable columns are read.
 * @param model - Compiled request and its variable origins.
 */
function assertVariableProvenanceDimensions(model: CompiledNetwork) {
  const columns = model.request.variables.length
  const origins = model.provenance.variables.length
  if (origins !== columns)
    throw new Error(
      `Variable provenance dimension mismatch: ${origins} origins for ${columns} compiled columns`,
    )
}

/** Locate the provenance written alongside an LP variable during compilation.
 * @param model - Compiled request and its variable origins.
 * @param column - Column in that request.
 * @returns The original domain identity for the column.
 */
export function variableOriginAt(model: CompiledNetwork, column: number) {
  assertVariableProvenanceDimensions(model)
  return readVariableOrigin(model.provenance.variables, column)
}

/** Read an own provenance slot from an array whose dimensions have been validated.
 * @param origins - Provenance in solver-vector order.
 * @param column - Column in that array.
 * @returns The original domain identity for the column.
 */
function readVariableOrigin(origins: CompiledNetwork['provenance']['variables'], column: number) {
  const origin = Object.hasOwn(origins, column) ? origins[column] : undefined
  if (!origin) throw new Error(`Missing variable provenance at column ${column}`)
  return origin
}

/** Project each trial's installation evidence without writing normal calculation results.
 * @param model - Exact model for this response, including fixed and existing installation.
 * @param response - Validated solver response, possibly without a feasible solution.
 * @returns Machine records; missing solutions retain unknown quantities rather than zero.
 */
export function constraintTrialInstallation(model: CompiledNetwork, response: LPResponse) {
  const solution = response.solution
  const solved = solution
    ? {
        valueAt: createSolutionValueReader(solution.values, model.request.variables.length),
        project: createMachineInstallationProjector(model, solution.feasibility),
      }
    : null
  return model.provenance.variables.flatMap((origin, column) =>
    origin.kind === 'operation' && origin.nodeId
      ? [
          {
            nodeId: origin.nodeId,
            quantities: solved
              ? solved.project(origin.nodeId, solved.valueAt(column), column)
              : null,
          },
        ]
      : [],
  )
}

/** List explicitly configured flow deliveries whose demand can be explored separately.
 * @param model - Captured original model.
 * @returns Port identities and labels for the analysis target selector.
 */
export function capacityAnalysisTargets(model: CompiledNetwork) {
  return model.ports
    .filter(port => {
      const boundary = model.configuration.ports[port.key]?.boundary
      return (
        port.semantics === 'flow' && boundary?.kind === 'delivery' && boundary.mode !== 'maximize'
      )
    })
    .map(port => ({ key: port.key, nodeId: port.nodeId, resourceId: port.resourceId }))
}

/** Identify existing cost layers that can be promoted without splitting mixed objectives.
 * @param model - Original compiled model.
 * @returns Cost-layer identities, priorities and participating resource labels.
 */
export function costAnalysisTargets(model: CompiledNetwork) {
  // LPRequestSchema bounds objective columns; assembleModel keeps provenance in the same column order.
  return model.request.objectives
    .filter(
      objective =>
        objective.coefficients.length > 0 &&
        objective.coefficients.every(term => term.value > 0) &&
        objective.coefficients.some(term =>
          ['source', 'spill'].includes(variableOriginAt(model, term.col).kind),
        ),
    )
    .map(objective => ({
      id: objective.id,
      priority: objective.priority,
      resources: [
        ...new Set(
          objective.coefficients.flatMap(term => {
            const origin = variableOriginAt(model, term.col)
            return model.ports
              .filter(port => origin.portKeys.includes(port.key))
              .map(port => port.resourceId)
          }),
        ),
      ],
    }))
}

/** One finite domain constraint available for explicit trial selection. */
export interface ConstraintTrialChoice {
  id: string
  change: ConstraintChange
  kind: 'operation' | 'source' | 'delivery' | 'spill' | 'splitter' | 'capacity'
  nodeIds: string[]
  resourceId?: string
  unit: string
}

/** Describe solution-vector quantities in their captured model units.
 * @param model - Compiled baseline shared by the trial comparisons.
 * @returns One label record for each variable, in solver-vector order.
 */
export function constraintTrialQuantities(model: CompiledNetwork) {
  return constraintTrialQuantityColumns(model).map(({ quantity }) => quantity)
}

/** Pair solver column identities and origins with their display quantities.
 * @param model - Compiled request and the provenance captured with it.
 * @returns One entry for each variable in solver-vector order.
 */
export function constraintTrialQuantityColumns(model: CompiledNetwork) {
  assertVariableProvenanceDimensions(model)
  const units = new UnitSystem(model.environment)
  return model.request.variables.map((variable, column) => {
    const origin = readVariableOrigin(model.provenance.variables, column)
    const port = model.ports.find(item => origin.portKeys.includes(item.key))
    const quantity = {
      kind: origin.kind,
      nodeId: origin.nodeId,
      resourceId: origin.kind === 'operation' ? undefined : port?.resourceId,
      unit:
        origin.kind === 'operation'
          ? 'operating_equivalent'
          : port
            ? units.expression(port.unit).toString()
            : undefined,
    }
    return { variable, origin, quantity }
  })
}

/** Enumerate domain constraints without guessing identities from LP identifier strings.
 * @param input - Captured domain input.
 * @returns Compiled baseline and eligible finite constraints; exact targets remain fixed.
 */
export function constraintTrialChoices(input: NetworkCompileInput): {
  model: CompiledNetwork
  choices: ConstraintTrialChoice[]
} {
  const model = compileNetwork(input)
  const units = new UnitSystem(model.environment)
  const choices: ConstraintTrialChoice[] = []
  for (const [index, variable] of model.request.variables.entries()) {
    // assembleModel creates each variable and its provenance together, in column order.
    if (variable.upper === null) continue
    const origin = variableOriginAt(model, index)
    const port = model.ports.find(item => origin.portKeys.includes(item.key))
    const unit = port ? units.expression(port.unit).toString() : ''
    if (origin.kind === 'operation' && origin.nodeId) {
      const upper = model.configuration.machines[origin.nodeId]?.operatingUpper
      if (upper !== null && upper !== undefined)
        choices.push({
          id: variable.id,
          kind: 'operation',
          change: { kind: 'operation', nodeId: origin.nodeId, upper },
          nodeIds: [origin.nodeId],
          unit: 'operating_equivalent',
        })
    } else if (origin.kind === 'splitter' && origin.nodeId) {
      choices.push({
        id: variable.id,
        kind: 'splitter',
        change: { kind: 'splitter', nodeId: origin.nodeId, upper: variable.upper },
        nodeIds: [origin.nodeId],
        resourceId: port?.resourceId,
        unit,
      })
    } else if (port) {
      // Boundary variables carry exactly one compiled port and its owning node.
      const address = port.key,
        boundary = model.configuration.ports[address]?.boundary
      if (
        !boundary ||
        boundary.kind === 'forbid_spill' ||
        boundary.capacity === null ||
        (boundary.kind === 'delivery' && boundary.mode === 'exact')
      )
        continue
      choices.push({
        id: variable.id,
        kind: boundary.kind,
        change: { kind: 'boundary', portKey: address, upper: boundary.capacity },
        nodeIds: [port.nodeId],
        resourceId: port.resourceId,
        unit,
      })
    }
  }
  for (const [id, origin] of Object.entries(model.provenance.rows)) {
    if (origin.kind !== 'capacity') continue
    const port = model.ports.find(item => item.netId === origin.netId)
    const semantics = port && model.configuration.ports[port.key]?.semantics
    if (!port || semantics?.kind !== 'capacity') continue
    choices.push({
      id,
      kind: 'capacity',
      change: { kind: 'capacity', portKey: port.key, upper: semantics.available },
      nodeIds: [
        ...new Set(
          model.ports.filter(item => item.netId === origin.netId).map(item => item.nodeId),
        ),
      ],
      resourceId: port.resourceId,
      unit: units.expression(port.unit).toString(),
    })
  }
  return { model, choices }
}
