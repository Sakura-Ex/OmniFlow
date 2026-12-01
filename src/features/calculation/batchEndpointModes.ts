import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { EndpointPort } from '@/common/types/recipe'
import type { GlobalResourceTableState } from '@/common/types/registry'
import type { UnitSnapshot } from '@/common/types/units'
import { identifyPorts, portIdentity } from '@/common/utils/ports'
import { buildResourceId } from '@/common/utils/resourceId'
import { resolveResourceUnit } from '@/common/utils/resourceUnit'
import { documentKey } from '@/common/utils/saveBaseline'
import { UnitSystem } from '@/common/units/UnitSystem'
import { legacyUnit } from '@/common/units/defaults'
import {
  NetworkConfigurationSchema,
  type Boundary,
  type NetworkConfiguration,
} from './networkConfig'
import {
  changeEndpointBoundaryMode,
  replaceEndpointBoundaryBatch,
  type EndpointMode,
} from './endpointBoundary'
import { portKey } from '@/common/utils/portAddress'

/** Authoritative inputs; batch preparation never reads application stores. */
export interface EndpointModeBatchInput {
  nodes: Node[]
  edges: Edge[]
  configuration: NetworkConfiguration
  environment: UnitSnapshot
  registry: Pick<GlobalResourceTableState, 'categories' | 'overrides' | 'entries'>
}

/** Explicit per-node eligibility and independently retained per-resource quantities. */
export interface EndpointModeBatchPreview {
  mode: EndpointMode
  targets: Array<{
    nodeId: string
    name: string
    portCount: number
    boundaries: Record<string, Boundary>
  }>
  skipped: Array<{ nodeId: string; reason: 'notEndpoint' | 'role' | 'nonFlow' | 'empty' }>
  selectedEdgeIds: string[]
  baseline: string
}

/** Entire candidate configuration or atomic refusal. */
export type EndpointModeBatchResult =
  | { ok: true; configuration: NetworkConfiguration; changed: boolean }
  | { ok: false; reason: 'stale' | 'invalid'; message: string }

const sourceModes: readonly EndpointMode[] = ['unlimited', 'limited']
const targetModes: readonly EndpointMode[] = ['demand', 'exact', 'maximize', 'spill', 'export']

/** Review selected endpoints for one explicit mode without changing any document inputs.
 * @param input - Graph selection, explicit unit environment and resource defaults.
 * @param mode - Requested source or target mode.
 * @returns Detached targets, skipped objects and their authoritative comparison baseline.
 */
export function captureEndpointModeBatch(
  input: EndpointModeBatchInput,
  mode: EndpointMode,
): EndpointModeBatchPreview {
  if (![...sourceModes, ...targetModes].includes(mode)) throw new Error('Unknown endpoint mode')
  const source = sourceModes.includes(mode)
  const configuration = NetworkConfigurationSchema.parse(input.configuration)
  if (new Set(input.nodes.map(node => node.id)).size !== input.nodes.length)
    throw new Error('Duplicate node identity')
  const units = UnitSystem.from(input.environment)
  const targets: EndpointModeBatchPreview['targets'] = [],
    skipped: EndpointModeBatchPreview['skipped'] = []
  const unitDefaults: Record<string, string | undefined> = {}
  Object.setPrototypeOf(unitDefaults, null)
  const selected = input.nodes.filter(node => node.selected)
  const selectedEdgeIds = input.edges.filter(edge => edge.selected).map(edge => edge.id)
  const reviewed = selected.map(node => {
    if (node.type !== 'sourceNode' && node.type !== 'targetNode') {
      skipped.push({ nodeId: node.id, reason: 'notEndpoint' })
      return { id: node.id, type: node.type }
    }
    if ((node.type === 'sourceNode') !== source) {
      skipped.push({ nodeId: node.id, reason: 'role' })
      return { id: node.id, type: node.type }
    }
    if (node.data.ports !== undefined && !Array.isArray(node.data.ports))
      throw new Error('Invalid endpoint ports')
    const ports = identifyPorts<EndpointPort>(node.data.ports ?? [], 'endpoint')
    const policies = ports.map(port => configuration.ports[portKey(node.id, portIdentity(port))])
    const reviewedNode = {
      id: node.id,
      type: node.type,
      ports: ports.map(port => ({
        portId: portIdentity(port),
        category: port.category,
        id: port.id,
        amount: port.amount,
        unit: port.unit,
        routing_mode: port.routing_mode,
        routing_locked: port.routing_locked,
      })),
      policies,
    }
    const reason = !ports.length
      ? 'empty'
      : policies.some(policy => policy && policy.semantics.kind !== 'flow')
        ? 'nonFlow'
        : null
    if (reason) {
      skipped.push({ nodeId: node.id, reason })
      return reviewedNode
    }
    const boundaries: Record<string, Boundary> = {}
    Object.setPrototypeOf(boundaries, null)
    for (const port of ports) {
      if (
        typeof port.category !== 'string' ||
        !port.category.trim() ||
        typeof port.id !== 'string' ||
        !port.id.trim() ||
        !Number.isFinite(port.amount) ||
        port.amount < 0
      )
        throw new Error('Invalid endpoint resource or amount')
      const id = portIdentity(port),
        resource = buildResourceId(port.category, port.id)
      const label = resolveResourceUnit(resource, input.registry)
      if (!port.unit) unitDefaults[resource] = label
      const expression = port.unit ?? legacyUnit(label)
      const fallback = units.toRate(port.amount, expression, 'rate_per_sec', 1)
      if (!Number.isFinite(fallback) || fallback < 0) throw new Error('Endpoint quantity overflow')
      const previous = configuration.ports[portKey(node.id, id)]?.boundary
      boundaries[id] = changeEndpointBoundaryMode(previous, mode, fallback)
    }
    const labels = ports.map(
      port =>
        input.registry.entries[buildResourceId(port.category, port.id)]?.displayName || port.id,
    )
    targets.push({ nodeId: node.id, name: labels.join(', '), portCount: ports.length, boundaries })
    return reviewedNode
  })
  const baseline = documentKey({
    mode,
    selected: reviewed.sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...selectedEdgeIds].sort(),
    environment: input.environment,
    unitDefaults,
  })
  return { mode, targets, skipped, selectedEdgeIds, baseline }
}

/** Recheck the reviewed scope and prepare all mode changes before any store mutation.
 * @param preview - Previously displayed eligible and skipped endpoints.
 * @param mode - Explicit requested mode, matching the preview.
 * @param current - Fresh authoritative inputs at commit time.
 * @returns Complete validated configuration; a no-op preserves the original reference.
 */
export function prepareEndpointModeBatch(
  preview: EndpointModeBatchPreview,
  mode: EndpointMode,
  current: EndpointModeBatchInput,
): EndpointModeBatchResult {
  let fresh: EndpointModeBatchPreview
  try {
    fresh = captureEndpointModeBatch(current, mode)
  } catch (failure) {
    return { ok: false, reason: 'invalid', message: String(failure) }
  }
  if (preview.mode !== mode || fresh.baseline !== preview.baseline)
    return {
      ok: false,
      reason: 'stale',
      message: 'Selected endpoints or their configuration changed',
    }
  if (!fresh.targets.length)
    return { ok: false, reason: 'invalid', message: 'No eligible endpoint selected' }
  try {
    const changes = fresh.targets.filter(target =>
      Object.entries(target.boundaries).some(
        ([id, boundary]) =>
          documentKey(current.configuration.ports[portKey(target.nodeId, id)]?.boundary) !==
          documentKey(boundary),
      ),
    )
    return {
      ok: true,
      configuration: changes.length
        ? replaceEndpointBoundaryBatch(current.configuration, changes)
        : current.configuration,
      changed: changes.length > 0,
    }
  } catch (failure) {
    return { ok: false, reason: 'invalid', message: String(failure) }
  }
}
