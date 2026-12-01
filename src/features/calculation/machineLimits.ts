import type { RecipeNodeData } from '@/common/types/recipe'
import {
  NetworkConfigurationSchema,
  type NetworkConfiguration,
} from '@/common/schemas/network.schema'

/** Effective configured machine bounds, independent of any solver result. */
export interface MachineLimits {
  installed: number | null
  operatingUpper: number | null
  effectiveUpper: number | null
  existing?: number
}

/** Resolve explicit machine policy before legacy recipe installation settings.
 * @param nodeId - Identity used for located configuration errors.
 * @param recipe - Authoritative recipe instance.
 * @param policy - Optional explicit machine policy; null values override legacy values.
 * @returns Declared installation/operation bounds and their effective minimum.
 */
export function resolveMachineLimits(
  nodeId: string,
  recipe: RecipeNodeData,
  policy?: NetworkConfiguration['machines'][string],
): MachineLimits {
  const installed = policy
    ? policy.installed
    : recipe.mode === 'limit'
      ? recipe.manual_machines
      : null
  if (recipe.mode === 'limit' && installed === undefined)
    throw new Error(`Fixed installation count required: ${nodeId}`)
  const operatingUpper = policy?.operatingUpper ?? null
  const upper = Math.min(operatingUpper ?? Infinity, installed ?? Infinity)
  return {
    installed: installed ?? null,
    operatingUpper,
    effectiveUpper: upper === Infinity ? null : upper,
    ...(policy?.existing !== undefined ? { existing: policy.existing } : {}),
  }
}

/** Replace only the operation bound while retaining declared installation and inventory.
 * @param nodeId - Machine identity used for located validation errors.
 * @param recipe - Authoritative installation settings when no policy exists yet.
 * @param policy - Optional explicit policy, including explicit null installation.
 * @param value - Finite nonnegative operation upper bound, or unlimited null.
 * @returns Validated detached policy for single or batch document edits.
 */
export function machinePolicyWithOperatingUpper(
  nodeId: string,
  recipe: RecipeNodeData,
  policy: NetworkConfiguration['machines'][string] | undefined,
  value: number | null,
): NetworkConfiguration['machines'][string] {
  const limits = resolveMachineLimits(nodeId, recipe, policy)
  const next = {
    installed: limits.installed,
    operatingUpper: value,
    ...(limits.existing !== undefined ? { existing: limits.existing } : {}),
  }
  NetworkConfigurationSchema.shape.machines.parse({ [nodeId]: next })
  return next
}

/** Update a single machine through the same bound primitive, preserving semantic no-ops.
 * @param configuration - Current complete network policies.
 * @param nodeId - Existing machine identity.
 * @param recipe - Authoritative machine settings.
 * @param value - Nonnegative operation limit or unlimited null.
 * @returns Detached configuration, or the original reference when the bound is unchanged.
 */
export function updateMachineOperatingUpper(
  configuration: NetworkConfiguration,
  nodeId: string,
  recipe: RecipeNodeData,
  value: number | null,
): NetworkConfiguration {
  const validated = NetworkConfigurationSchema.parse(configuration)
  const policy = validated.machines[nodeId]
  const next = machinePolicyWithOperatingUpper(nodeId, recipe, policy, value)
  if (resolveMachineLimits(nodeId, recipe, policy).operatingUpper === value) return configuration
  return { ...validated, machines: { ...validated.machines, [nodeId]: next } }
}
