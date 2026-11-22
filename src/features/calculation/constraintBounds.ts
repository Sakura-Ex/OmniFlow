import { UnitSystem } from '@/common/units/UnitSystem'
import type { GraphNodeOf } from '@/common/types/graphNode'
import { SplitterNodeDataSchema } from '@/common/schemas/splitter.schema'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { machinePolicyWithOperatingUpper, resolveMachineLimits } from './machineLimits'
import type { CompiledNetwork, NetworkCompileInput } from './networkCompiler'
import type { NetworkPortConfiguration } from './networkConfig'

/** A domain bound address, independent of exploration direction. */
export type ConstraintParameter =
  | { kind: 'operation'; nodeId: string }
  | { kind: 'splitter'; nodeId: string }
  | { kind: 'boundary'; portKey: string }
  | { kind: 'capacity'; portKey: string }

/** Find a splitter in either the captured graph or its detached candidate.
 * @param input - Domain input containing the selected node.
 * @param nodeId - Splitter identity.
 * @returns The editable splitter.
 */
function constraintSplitter(input: NetworkCompileInput, nodeId: string) {
  const node = input.nodes.find(
    (item): item is GraphNodeOf<'splitterNode'> =>
      item.id === nodeId && item.type === 'splitterNode',
  )
  if (!node) throw new Error('Constraint splitter no longer exists')
  return node
}

/** Locate a selected port in the captured compiled model.
 * @param model - Original compiled model.
 * @param address - Persistent port address.
 * @returns Compiled port and its network identity.
 */
function constraintPort(model: CompiledNetwork, address: string) {
  const port = model.ports.find(item => item.key === address)
  if (!port) throw new Error('Constraint port no longer exists')
  return port
}

/** Resolve the boundary whose capacity a trial may change.
 * @param policy - Captured per-port configuration.
 * @returns Boundary with an adjustable capacity.
 */
function adjustableBoundary(policy: NetworkPortConfiguration | undefined) {
  const boundary = policy?.boundary
  if (!boundary || boundary.kind === 'forbid_spill')
    throw new Error('Constraint port has no adjustable boundary')
  if (boundary.kind === 'delivery' && boundary.mode === 'exact')
    throw new Error('Exact delivery is a target, not an adjustable capacity')
  return boundary
}

/** Resolve a finite adjustable bound and the canonical units describing its value.
 * @param input - Original immutable inputs matching the compiled model.
 * @param model - Original compiled model and normalized configuration.
 * @param parameter - Explicit machine, splitter, boundary or shared-pool address.
 * @returns Original finite value, units and optional resource identity.
 */
export function describeConstraintBound(
  input: NetworkCompileInput,
  model: CompiledNetwork,
  parameter: ConstraintParameter,
) {
  let before: number | null
  let port: CompiledNetwork['ports'][number] | undefined
  if (parameter.kind === 'operation') {
    const recipe = input.recipes[parameter.nodeId]
    if (
      !recipe ||
      !model.provenance.variables.some(
        origin => origin.kind === 'operation' && origin.nodeId === parameter.nodeId,
      )
    )
      throw new Error('Constraint machine no longer exists')
    before = resolveMachineLimits(
      parameter.nodeId,
      recipe,
      model.configuration.machines[parameter.nodeId],
    ).operatingUpper
  } else if (parameter.kind === 'splitter') {
    const node = constraintSplitter(input, parameter.nodeId)
    before = SplitterNodeDataSchema.parse(stripCalculationResults(node.data)).capacity
    port = model.ports.find(port => port.nodeId === node.id && port.direction === 'input')
    if (!port) throw new Error('Constraint splitter input no longer exists')
  } else {
    const policy = model.configuration.ports[parameter.portKey]
    if (!policy) throw new Error('Constraint port no longer exists')
    port = constraintPort(model, parameter.portKey)
    if (parameter.kind === 'boundary') {
      before = adjustableBoundary(policy).capacity
    } else {
      if (policy.semantics.kind !== 'capacity')
        throw new Error('Constraint port is not a capacity pool')
      before = policy.semantics.available
    }
  }
  if (before === null || !Number.isFinite(before))
    throw new Error('Constraint requires an existing finite bound')
  return {
    before,
    unit: port
      ? new UnitSystem(model.environment).expression(port.unit).toString()
      : 'operating_equivalent',
    resourceId: port?.resourceId,
  }
}

/** Replace one bound in a detached input without choosing an exploration direction.
 * @param baseline - Original immutable inputs matching the compiled model.
 * @param original - Original compiled model and normalized configuration.
 * @param parameter - Explicit adjustable finite bound.
 * @param value - Nonnegative finite replacement in canonical units.
 * @param requestId - Candidate request identity.
 * @returns Detached candidate retaining fixed installation, inventory and shared-pool consistency.
 */
export function replaceConstraintBound(
  baseline: NetworkCompileInput,
  original: CompiledNetwork,
  parameter: ConstraintParameter,
  value: number,
  requestId: string,
): NetworkCompileInput {
  if (!Number.isFinite(value) || value < 0)
    throw new Error('Constraint value must be finite and nonnegative')
  describeConstraintBound(baseline, original, parameter)
  const input = structuredClone(baseline)
  input.requestId = requestId
  input.configuration = structuredClone(original.configuration)
  if (parameter.kind === 'operation') {
    const recipe = input.recipes[parameter.nodeId]
    if (!recipe) throw new Error('Constraint machine no longer exists')
    input.configuration.machines[parameter.nodeId] = machinePolicyWithOperatingUpper(
      parameter.nodeId,
      recipe,
      input.configuration.machines[parameter.nodeId],
      value,
    )
  } else if (parameter.kind === 'splitter') {
    const node = constraintSplitter(input, parameter.nodeId)
    node.data = { ...node.data, capacity: value }
  } else if (parameter.kind === 'boundary') {
    const boundary = adjustableBoundary(input.configuration.ports[parameter.portKey])
    boundary.capacity = value
  } else {
    const net = constraintPort(original, parameter.portKey).netId
    for (const port of original.ports.filter(port => port.netId === net)) {
      const semantics = input.configuration.ports[port.key]?.semantics
      if (semantics?.kind === 'capacity') semantics.available = value
    }
  }
  return input
}
