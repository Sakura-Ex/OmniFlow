import type { ResourceEntry } from '@/common/types/registry'
import { portKey } from '@/common/utils/portAddress'
import { graphPorts, type GraphPort } from './graphPorts'
import type { NetworkConfiguration } from './networkConfig'
import type { PlanningInputs } from './planningDraft'

/** Resolve the nodes and port rows visible in the planning editor.
 * @param inputs - Frozen graph, recipe and unit owners captured when editing started.
 * @param nodeId - Restrict the view to a single node when supplied.
 * @param search - Node and resource search text.
 * @param entries - Registry names included in resource matching.
 * @param policies - Current draft port policies used to select objectives and obsolete entries.
 * @returns Visible rows, their source order and any port-resolution error.
 */
export function planningEditorView(
  inputs: PlanningInputs,
  nodeId: string | undefined,
  search: string,
  entries: Record<string, ResourceEntry>,
  policies: NetworkConfiguration['ports'],
) {
  const { nodes, recipes, environment } = inputs
  const focused = nodes.find(node => node.id === nodeId)
  const visibleNodes = nodeId ? nodes.filter(node => node.id === nodeId) : nodes
  let ports: GraphPort[] = []
  let portError: string | null = null
  try {
    ports = graphPorts(visibleNodes, recipes, environment)
  } catch (failure) {
    portError = failure instanceof Error ? failure.message : String(failure)
  }
  /**
   * Resolve a machine name, node label or fallback ID.
   * @param id - Canvas node instance ID.
   * @returns The first available name, label, or ID.
   */
  const nodeName = (id: string): string =>
    recipes[id]?.machine_name || nodes.find(node => node.id === id)?.data.label || id
  const query = search.trim().toLocaleLowerCase()
  /**
   * Match the search text against node identity, name and resource.
   * @param id - Canvas node instance ID.
   * @param resource - Optional resource identity to include in the search.
   * @returns Whether the row matches the current text filter.
   */
  const matches = (id: string, resource = '') =>
    [id, nodeName(id), resource].join(' ').toLocaleLowerCase().includes(query)
  const filteredPorts = ports.filter(port =>
    matches(
      port.nodeId,
      port.port.id + ' ' + port.port.category + ' ' + (entries[port.resourceId]?.displayName ?? ''),
    ),
  )
  const machineNodes = visibleNodes.filter(
    node =>
      node.type === 'recipeNode' &&
      (matches(node.id) || filteredPorts.some(port => port.nodeId === node.id)),
  )
  const optimizationPorts = filteredPorts.filter(port => {
    const boundary = policies[portKey(port.nodeId, port.portId)]?.boundary
    return (
      boundary?.kind === 'source' ||
      boundary?.kind === 'spill' ||
      (boundary?.kind === 'delivery' &&
        (boundary.mode === 'maximize' || boundary.objective !== undefined))
    )
  })
  const addresses = new Set(ports.map(port => portKey(port.nodeId, port.portId)))
  const obsoletePortKeys = nodeId ? [] : Object.keys(policies).filter(key => !addresses.has(key))
  return {
    focused,
    visibleNodes,
    filteredPorts,
    machineNodes,
    optimizationPorts,
    obsoletePortKeys,
    nodeName,
    portError,
  }
}

/** Group port rows without changing the order within a resource category.
 * @param ports - Rows selected for the current section.
 * @param categoryOrder - Resource categories in registry order.
 * @returns Grouped rows in the editor's display order.
 */
export function groupPlanningPorts(ports: GraphPort[], categoryOrder: string[]) {
  const groups = new Map<string, GraphPort[]>()
  for (const port of ports) {
    const group = groups.get(port.port.category) ?? []
    group.push(port)
    groups.set(port.port.category, group)
  }
  return [...groups].sort(([a], [b]) => categoryOrder.indexOf(a) - categoryOrder.indexOf(b))
}
