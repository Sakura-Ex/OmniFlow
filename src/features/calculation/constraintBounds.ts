import { UnitSystem } from '@/common/units/UnitSystem'
import type { GraphNodeOf } from '@/common/types/graphNode'
import { SplitterNodeDataSchema } from '@/common/schemas/splitter.schema'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { machinePolicyWithOperatingUpper, resolveMachineLimits } from './machineLimits'
import type { CompiledNetwork, NetworkCompileInput } from './networkCompiler'

/** A domain bound address, independent of exploration direction. */
export type ConstraintParameter =
  | { kind: 'operation'; nodeId: string }
  | { kind: 'splitter'; nodeId: string }
  | { kind: 'boundary'; portKey: string }
  | { kind: 'capacity'; portKey: string }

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
  let address: string | undefined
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
    const node = input.nodes.find(
      item => item.id === parameter.nodeId && item.type === 'splitterNode',
    )
    if (!node) throw new Error('Constraint splitter no longer exists')
    before = SplitterNodeDataSchema.parse(stripCalculationResults(node.data)).capacity
    address = model.ports.find(port => port.nodeId === node.id && port.direction === 'input')?.key
    if (!address) throw new Error('Constraint splitter input no longer exists')
  } else {
    address = parameter.portKey
    const policy = model.configuration.ports[address]
    if (!policy || !model.ports.some(port => port.key === address))
      throw new Error('Constraint port no longer exists')
    if (parameter.kind === 'boundary') {
      const boundary = policy.boundary
      if (!boundary || boundary.kind === 'forbid_spill')
        throw new Error('Constraint port has no adjustable boundary')
      if (boundary.kind === 'delivery' && boundary.mode === 'exact')
        throw new Error('Exact delivery is a target, not an adjustable capacity')
      before = boundary.capacity
    } else {
      if (policy.semantics.kind !== 'capacity')
        throw new Error('Constraint port is not a capacity pool')
      before = policy.semantics.available
    }
  }
  if (before === null || !Number.isFinite(before))
    throw new Error('Constraint requires an existing finite bound')
  const port = address ? model.ports.find(item => item.key === address) : undefined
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
    input.configuration.machines[parameter.nodeId] = machinePolicyWithOperatingUpper(
      parameter.nodeId,
      input.recipes[parameter.nodeId],
      input.configuration.machines[parameter.nodeId],
      value,
    )
  } else if (parameter.kind === 'splitter') {
    // describeConstraintBound validated this splitter before the synchronous clone.
    const node = input.nodes.find(
      (item): item is GraphNodeOf<'splitterNode'> =>
        item.id === parameter.nodeId && item.type === 'splitterNode',
    )!
    node.data = { ...node.data, capacity: value }
  } else if (parameter.kind === 'boundary') {
    const boundary = input.configuration.ports[parameter.portKey].boundary!
    if (boundary.kind !== 'forbid_spill') boundary.capacity = value
  } else {
    const net = original.ports.find(port => port.key === parameter.portKey)!.netId
    for (const port of original.ports.filter(port => port.netId === net)) {
      const semantics = input.configuration.ports[port.key]?.semantics
      if (semantics?.kind === 'capacity') semantics.available = value
    }
  }
  return input
}
