import {
  describeConstraintBound,
  replaceConstraintBound,
  type ConstraintParameter,
} from './constraintBounds'
import type { LPRequest, LPResponse } from '@/common/types/lp'
import { compileNetwork, type CompiledNetwork, type NetworkCompileInput } from './networkCompiler'
import type { ConstraintTrial } from './constraintTrial'

/** One explicitly selected finite upper bound, without an implied expansion direction. */
export type ScanParameter = ConstraintParameter

/** A completed sample retains either validated solver evidence or a local input failure. */
type ParameterScanPoint =
  | {
      status: LPResponse['status']
      value: number
      input: NetworkCompileInput
      model: CompiledNetwork
      response: LPResponse
      error?: never
    }
  | {
      status: 'invalid_input'
      value: number
      input: NetworkCompileInput
      model: null
      response: null
      error: string
    }

/** Independent samples of one constraint; this does not establish a continuous optimum. */
export interface ParameterScanRun {
  status: 'complete' | 'cancelled' | 'budget_exhausted'
  parameter: ScanParameter
  before: number
  unit: string
  resourceId?: string
  values: number[]
  points: ParameterScanPoint[]
}

/** Generate a bounded, inclusive uniform grid without duplicate floating-point samples.
 * @param min - Nonnegative lower endpoint.
 * @param max - Finite upper endpoint, strictly above the lower endpoint.
 * @param samples - Integer sample count from 2 through 31.
 * @returns Distinct finite values including both exact endpoints.
 */
export function parameterScanValues(min: number, max: number, samples: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max <= min)
    throw new Error('Choose a finite nonnegative range with maximum above minimum')
  if (!Number.isInteger(samples) || samples < 2 || samples > 31)
    throw new Error('Choose between 2 and 31 samples')
  const values = Array.from({ length: samples }, (_, index) =>
    index === samples - 1 ? max : min + (max - min) * (index / (samples - 1)),
  )
  if (new Set(values).size !== samples || values.some(value => !Number.isFinite(value)))
    throw new Error('Range is too narrow for distinct finite samples')
  return values
}

/** Prepare one nonnegative sample, including values below or equal to the original bound.
 * @param baseline - Original inputs, never mutated.
 * @param parameter - Explicit finite bound.
 * @param value - Nonnegative replacement bound.
 * @param requestId - Unique candidate request identity.
 * @returns Compiled sample and its original bound/units, preserving every original objective.
 */
export function prepareParameterScanPoint(
  baseline: NetworkCompileInput,
  parameter: ScanParameter,
  value: number,
  requestId: string,
): ConstraintTrial {
  if (!Number.isFinite(value) || value < 0)
    throw new Error('Sample value must be finite and nonnegative')
  const original = compileNetwork(baseline)
  const description = describeConstraintBound(baseline, original, parameter)
  const input = replaceConstraintBound(baseline, original, parameter, value, requestId)
  const model = compileNetwork(input)
  return { input, model, change: { ...parameter, upper: value }, ...description, after: value }
}

/** Solve each independent sample with its own request identity and a total deadline.
 * @param options - Captured input, one parameter, sampling grid and bounded transport.
 * @param options.input - Original domain inputs.
 * @param options.parameter - One existing finite constraint.
 * @param options.min - Inclusive nonnegative minimum.
 * @param options.max - Inclusive maximum, above the minimum.
 * @param options.samples - Integer count from 2 through 31.
 * @param options.requestPrefix - Unique namespace for this scan.
 * @param options.budgetMs - Total compilation/transport budget, at most 60 seconds.
 * @param options.solve - Transport returning validated evidence with cancellation and bounded requests.
 * @param options.isCurrent - Whether this scan remains selected and authorized.
 * @param options.now - Injectable monotonic clock.
 * @returns Completed samples, including infeasible/local-invalid states; cancellation discards evidence.
 */
export async function runParameterScan(options: {
  input: NetworkCompileInput
  parameter: ScanParameter
  min: number
  max: number
  samples: number
  requestPrefix: string
  budgetMs: number
  solve: (request: LPRequest) => Promise<LPResponse>
  isCurrent: () => boolean
  now?: () => number
}): Promise<ParameterScanRun> {
  if (!Number.isFinite(options.budgetMs) || options.budgetMs <= 0 || options.budgetMs > 60000)
    throw new Error('Scan budget must be between 0 and 60000 ms')
  const now = options.now ?? (() => performance.now()),
    deadline = now() + options.budgetMs
  const values = parameterScanValues(options.min, options.max, options.samples)
  const input = structuredClone(options.input),
    parameter = structuredClone(options.parameter),
    requestPrefix = options.requestPrefix
  const original = compileNetwork(input)
  const result: ParameterScanRun = {
    status: 'complete',
    parameter,
    ...describeConstraintBound(input, original, parameter),
    values,
    points: [],
  }
  /**
   * Discard partial points when returning a cancelled scan.
   * @returns Cancelled result carrying the scan definition and no points.
   */
  const cancelled = (): ParameterScanRun => ({ ...result, status: 'cancelled', points: [] })
  for (const [index, value] of values.entries()) {
    if (!options.isCurrent()) return cancelled()
    if (now() >= deadline) return { ...result, status: 'budget_exhausted' }
    const candidate = replaceConstraintBound(
      input,
      original,
      parameter,
      value,
      `${requestPrefix}:${index}`,
    )
    let model: CompiledNetwork
    try {
      model = compileNetwork(candidate)
    } catch (error) {
      if (!options.isCurrent()) return cancelled()
      if (now() >= deadline) return { ...result, status: 'budget_exhausted' }
      result.points.push({
        status: 'invalid_input',
        value,
        input: candidate,
        model: null,
        response: null,
        error: String(error),
      })
      continue
    }
    const remaining = Math.floor(deadline - now())
    if (remaining <= 0) return { ...result, status: 'budget_exhausted' }
    const request = {
      ...model.request,
      solver_options: { ...model.request.solver_options, time_limit_ms: remaining },
    }
    let response: LPResponse
    try {
      response = await options.solve(request)
    } catch (error) {
      if (!options.isCurrent()) return cancelled()
      if (now() >= deadline) return { ...result, status: 'budget_exhausted' }
      throw error
    }
    if (!options.isCurrent()) return cancelled()
    if (now() > deadline) return { ...result, status: 'budget_exhausted' }
    result.points.push({ status: response.status, value, input: candidate, model, response })
  }
  return result
}
