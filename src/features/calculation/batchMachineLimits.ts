import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import { RecipeNodeDataSchema } from '@/common/schemas/recipe.schema'
import {
  NetworkConfigurationSchema,
  type NetworkConfiguration,
} from '@/common/schemas/network.schema'
import { documentKey } from '@/common/utils/saveBaseline'
import {
  machinePolicyWithOperatingUpper,
  resolveMachineLimits,
  type MachineLimits,
} from './machineLimits'

/** Explicit inputs; batch planning never reads stores or requires a solvable LP. */
export interface MachineLimitBatchInput {
  nodes: readonly Node[]
  edges: readonly Edge[]
  recipes: Record<string, RecipeNodeData>
  configuration: NetworkConfiguration
}

/** Reviewed selected machines and separate information about skipped graph objects. */
export interface MachineLimitBatchPreview {
  targets: Array<{ nodeId: string; name: string; limits: MachineLimits }>
  skippedNodeIds: string[]
  selectedEdgeIds: string[]
  operatingUpper: { kind: 'common'; value: number | null } | { kind: 'mixed' } | { kind: 'empty' }
  baseline: string
}

/** One complete candidate, or refusal without partial writes. */
export type MachineLimitBatchResult =
  | { ok: true; configuration: NetworkConfiguration; changed: boolean }
  | { ok: false; reason: 'stale' | 'invalid'; message: string }

/** Capture selection and operation settings while exposing configured and effective bounds separately.
 * @param input - Current graph selection, recipes and explicit network policies.
 * @returns Detached preview; any missing or invalid selected machine rejects the whole capture.
 */
export function captureMachineLimitBatch(input: MachineLimitBatchInput): MachineLimitBatchPreview {
  return recaptureMachineLimitBatch(input).preview
}

/** Capture the preview and retain validated inputs for a synchronous write.
 * @param input - Current graph selection, recipes and policies.
 * @returns Preview and the inputs used to build it.
 */
function recaptureMachineLimitBatch(input: MachineLimitBatchInput) {
  const configuration = NetworkConfigurationSchema.parse(input.configuration)
  const selected = input.nodes.filter(node => node.selected)
  if (new Set(selected.map(node => node.id)).size !== selected.length)
    throw new Error('Duplicate selected node identity')
  const machines = selected.filter(node => node.type === 'recipeNode')
  const reviewed = machines.map(node => {
    const recipe = Object.hasOwn(input.recipes, node.id) ? input.recipes[node.id] : undefined
    if (!recipe) throw new Error(`Missing selected recipe: ${node.id}`)
    if (!RecipeNodeDataSchema.shape.mode.safeParse(recipe.mode).success)
      throw new Error(`Invalid machine mode: ${node.id}`)
    const policy = configuration.machines[node.id]
    const limits = resolveMachineLimits(node.id, recipe, policy)
    // The resolver supplies semantics; the existing policy schema supplies numeric validation.
    machinePolicyWithOperatingUpper(node.id, recipe, policy, limits.operatingUpper)
    return {
      target: { nodeId: node.id, name: recipe.machine_name || node.id, limits },
      recipe,
      policy,
    }
  })
  const targets = reviewed.map(item => item.target)
  const [first] = targets
  const selectedEdgeIds = input.edges.filter(edge => edge.selected).map(edge => edge.id)
  const operatingUpper: MachineLimitBatchPreview['operatingUpper'] =
    first === undefined
      ? { kind: 'empty' }
      : targets.every(target => target.limits.operatingUpper === first.limits.operatingUpper)
        ? { kind: 'common', value: first.limits.operatingUpper }
        : { kind: 'mixed' }
  const baseline = documentKey({
    selection: selected
      .map(node => ({ id: node.id, type: node.type }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...selectedEdgeIds].sort(),
    targets: reviewed
      .map(({ target, recipe, policy }) => ({
        id: target.nodeId,
        policy,
        mode: recipe.mode ?? 'auto',
        manual_machines: recipe.manual_machines,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  })
  return {
    configuration,
    reviewed,
    preview: {
      targets,
      skippedNodeIds: selected.filter(node => node.type !== 'recipeNode').map(node => node.id),
      selectedEdgeIds,
      operatingUpper,
      baseline,
    } satisfies MachineLimitBatchPreview,
  }
}

/** Recheck reviewed targets and replace their operation bounds in one detached configuration.
 * @param preview - Preview captured before asynchronous draft resolution.
 * @param value - Finite nonnegative upper bound or unlimited null.
 * @param current - Fresh graph inputs after draft handling; unrelated edits remain intact.
 * @returns Complete candidate or stale/invalid refusal; no-op preserves the original configuration.
 */
export function prepareMachineLimitBatch(
  preview: MachineLimitBatchPreview,
  value: number | null,
  current: MachineLimitBatchInput,
): MachineLimitBatchResult {
  if (value !== null && (!Number.isFinite(value) || value < 0))
    return {
      ok: false,
      reason: 'invalid',
      message: 'Machine operation bound must be finite and nonnegative, or null',
    }
  let fresh: ReturnType<typeof recaptureMachineLimitBatch>
  try {
    fresh = recaptureMachineLimitBatch(current)
  } catch (failure) {
    return { ok: false, reason: 'stale', message: String(failure) }
  }
  if (fresh.preview.baseline !== preview.baseline)
    return { ok: false, reason: 'stale', message: 'Selected machines or their limits changed' }
  if (!fresh.reviewed.length)
    return { ok: false, reason: 'invalid', message: 'Select at least one recipe machine' }
  const changed = fresh.reviewed.filter(({ target }) => target.limits.operatingUpper !== value)
  if (!changed.length) return { ok: true, configuration: current.configuration, changed: false }
  for (const { target, recipe, policy } of changed)
    fresh.configuration.machines[target.nodeId] = machinePolicyWithOperatingUpper(
      target.nodeId,
      recipe,
      policy,
      value,
    )
  return { ok: true, configuration: fresh.configuration, changed: true }
}
