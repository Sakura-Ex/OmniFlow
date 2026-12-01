import { portKey } from '@/common/utils/portAddress'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { UnitSnapshot } from '@/common/types/units'
import type { CalculateResponse } from '@/common/types/api'
import type { DiagnosticReport } from '@/features/calculation/diagnostics'
import { connectionIssue, graphPorts, type GraphPort } from '@/features/calculation/graphPorts'
import { buildResourceId, parseResourceId } from '@/common/utils/resourceId'
import type { NodeGroup } from './nodeGroups'

/** Machine operation evidence; non-machine rows do not have an operation status. */
type BrowserOperationStatus = 'running' | 'idle' | 'unknown'

/** Flat presentation of a real canvas object, independent of selection and layout. */
export interface BrowserObject {
  id: string
  type: 'recipeNode' | 'sourceNode' | 'targetNode' | 'splitterNode' | 'otherNode'
  name: string
  resourceIds: string[]
  searchText: string
  hasIssue: boolean
  operationStatus: BrowserOperationStatus | null
}

/** Authoritative inputs needed to browse objects and attach located issue evidence. */
interface BrowserInput {
  nodes: Node[]
  edges: Edge[]
  recipes: Record<string, RecipeNodeData>
  environment: UnitSnapshot
  entries: Record<string, { displayName?: string }>
  issues: NonNullable<CalculateResponse['errors']>
  diagnostics?: DiagnosticReport
  acceptedResult?: CalculateResponse | null
  calculationStatus?: 'idle' | 'running' | 'success' | 'feasible' | 'stale' | 'error'
}

/** Retain searchable resource identities even when a malformed recipe cannot be evaluated.
 * @param value - An explicit resource-like value from a supported node.
 * @returns Its resource key, when declared.
 */
function resourceKey(value: unknown): string[] {
  if (!value || typeof value !== 'object') return []
  const resource = value as Record<string, unknown>
  return typeof resource.category === 'string' && typeof resource.id === 'string'
    ? [buildResourceId(resource.category, resource.id)]
    : []
}

/** Classify a persisted node kind for the object browser.
 * @param type - Node kind from the document.
 * @returns A recognized kind or the fallback for an unknown object.
 */
function browserNodeType(type: string | undefined): BrowserObject['type'] {
  return type === 'recipeNode' ||
    type === 'sourceNode' ||
    type === 'targetNode' ||
    type === 'splitterNode'
    ? type
    : 'otherNode'
}

/** Derive searchable objects without changing the graph or treating limits as failures.
 * @param input - Current authoritative graph, definitions and explicit issue evidence.
 * @returns One row per real node, in document order.
 */
export function deriveBrowserObjects(input: BrowserInput): BrowserObject[] {
  const result = input.acceptedResult
  const current =
    (input.calculationStatus === 'success' || input.calculationStatus === 'feasible') &&
    (result?.status === 'success' ||
      (result?.status === 'limit_reached' && result.has_verified_solution === true)) &&
    result.has_verified_solution !== false
  const issueIds = new Set<string>()
  for (const issue of input.issues) {
    if (issue.node_id) issueIds.add(issue.node_id)
    for (const part of issue.path) {
      if (typeof part !== 'string') continue
      try {
        const address: unknown = JSON.parse(part)
        if (Array.isArray(address) && typeof address[0] === 'string') issueIds.add(address[0])
      } catch {
        /* Plain path components are not node identities. */
      }
    }
  }
  if (input.diagnostics && input.diagnostics.status !== 'stale') {
    input.diagnostics.issues.forEach(issue => issue.nodeIds.forEach(id => issueIds.add(id)))
  }
  const allPorts: GraphPort[] = []
  const rows = input.nodes.map((node): BrowserObject => {
    const type = browserNodeType(node.type)
    const recipe = input.recipes[node.id]
    const data = node.data
    const explicitName =
      type === 'recipeNode' && recipe?.machine_name
        ? recipe.machine_name
        : typeof data.label === 'string'
          ? data.label
          : ''
    const explicit =
      type === 'recipeNode' && recipe
        ? [
            recipe.inputs,
            recipe.outputs,
            recipe.base_inputs,
            recipe.base_outputs,
            recipe.base_utility_inputs,
            recipe.base_utility_outputs,
          ].flatMap(ports => (ports ?? []).flatMap(resourceKey))
        : node.type === 'splitterNode'
          ? resourceKey(node.data.input)
          : node.type === 'sourceNode' || node.type === 'targetNode'
            ? (node.data.ports ?? []).flatMap(resourceKey)
            : []
    let final: string[] = []
    try {
      const ports = graphPorts([node], input.recipes, input.environment)
      allPorts.push(...ports)
      final = ports.map(port => port.resourceId)
    } catch {
      issueIds.add(node.id)
    }
    const resourceIds = [...new Set([...explicit, ...final])]
    const name =
      explicitName ||
      resourceIds.map(id => input.entries[id]?.displayName || parseResourceId(id).id).join(' · ')
    const operation = current ? result.node_results?.[node.id]?.operating_equivalent : undefined
    const operationStatus =
      type !== 'recipeNode'
        ? null
        : typeof operation !== 'number' || !Number.isFinite(operation) || operation < 0
          ? 'unknown'
          : operation > 0
            ? 'running'
            : 'idle'
    return {
      id: node.id,
      type,
      name,
      resourceIds,
      hasIssue: false,
      operationStatus,
      searchText: [
        node.id,
        name,
        recipe?.recipe_id ?? '',
        ...resourceIds,
        ...resourceIds.map(id => input.entries[id]?.displayName ?? ''),
      ]
        .join('\n')
        .toLocaleLowerCase(),
    }
  })
  const portIndex = new Map(allPorts.map(port => [portKey(port.nodeId, port.portId), port]))
  for (const edge of input.edges) {
    if (connectionIssue(edge, allPorts, portIndex)) {
      issueIds.add(edge.source)
      issueIds.add(edge.target)
    }
  }
  return rows.map(row => ({ ...row, hasIssue: issueIds.has(row.id) }))
}

/** View-only filters and stable ordering; document order breaks equal sort keys. */
export interface BrowserFilterOptions {
  kind?: 'all' | BrowserObject['type'] | 'issues'
  sort?: 'document' | 'name' | 'type'
  resourceId?: string
  status?: 'all' | BrowserOperationStatus
}

/** Match all query terms without changing graph order or selection.
 * @param objects - Derived rows in document order.
 * @param query - User-entered name, identity or resource terms.
 * @param options - Type/issues, exact resource and machine-operation filters plus ordering.
 * @returns Matching presentation rows only.
 */
export function filterBrowserObjects(
  objects: BrowserObject[],
  query: string,
  options: BrowserFilterOptions = {},
): BrowserObject[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const visible = objects.filter(
    object =>
      (!options.kind ||
        options.kind === 'all' ||
        (options.kind === 'issues' ? object.hasIssue : object.type === options.kind)) &&
      (!options.resourceId || object.resourceIds.includes(options.resourceId)) &&
      (!options.status || options.status === 'all' || object.operationStatus === options.status) &&
      terms.every(term => object.searchText.includes(term)),
  )
  if (options.sort === 'name')
    visible.sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }))
  if (options.sort === 'type') visible.sort((left, right) => left.type.localeCompare(right.type))
  return visible
}

/** Group visible rows while keeping counts and actions based on full membership.
 * @param groups - Document groups in their saved order.
 * @param objects - All derived rows in document order.
 * @param visible - Filtered rows in the current sort order.
 * @param sort - Current sort mode.
 * @param ungroupedName - Localized label for objects outside a group.
 * @returns Display sections with visible rows and full issue counts.
 */
export function groupBrowserObjects(
  groups: NodeGroup[],
  objects: BrowserObject[],
  visible: BrowserObject[],
  sort: NonNullable<BrowserFilterOptions['sort']>,
  ungroupedName: string,
) {
  const assigned = new Set(groups.flatMap(group => group.nodeIds))
  const issueIds = objects.filter(object => object.hasIssue).map(object => object.id)
  return [
    ...groups.map(group => ({
      ...group,
      issues: issueIds.filter(id => group.nodeIds.includes(id)).length,
      members: visible
        .filter(object => group.nodeIds.includes(object.id))
        .sort((a, b) =>
          sort === 'document' ? group.nodeIds.indexOf(a.id) - group.nodeIds.indexOf(b.id) : 0,
        ),
    })),
    {
      id: '',
      name: ungroupedName,
      nodeIds: objects.filter(object => !assigned.has(object.id)).map(object => object.id),
      issues: issueIds.filter(id => !assigned.has(id)).length,
      members: visible.filter(object => !assigned.has(object.id)),
    },
  ]
}
