import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { UnitSystem } from '@/common/units/UnitSystem'
import { portKey } from '@/common/utils/portAddress'
import type { GraphNode } from '@/common/types/graphNode'
import type { GraphPort } from '../graphPorts'
import { groupPlanningPorts } from '../planningEditorView'
import { PlanningPortRow, type PlanningPortView } from './PlanningPortRow'
import type { usePlanningDraft } from './usePlanningDraft'
import styles from './BoundaryEditor.module.css'

/** Bind the draft session, visible nodes and resource registry to the port-group renderer.
 * @param nodeId - Focused node ID, or undefined for the whole document.
 * @param session - Planning draft session supplying inputs, port policies and edit actions.
 * @param visibleNodes - Nodes visible in the current editor scope, in document order.
 * @param nodeName - Resolver from a canvas node ID to its display name.
 * @returns Function rendering one grouped section per resource category for the given ports.
 */
export function usePlanningPortGroups(
  nodeId: string | undefined,
  session: ReturnType<typeof usePlanningDraft>,
  visibleNodes: GraphNode[],
  nodeName: (id: string) => string,
) {
  const { inputs, draft } = session
  const { nodes, environment } = inputs
  const entries = useGlobalResourceTable(state => state.entries)
  const categories = useGlobalResourceTable(state => state.categories)
  const units = UnitSystem.from(environment)
  return (items: GraphPort[], view: PlanningPortView = 'boundary') =>
    groupPlanningPorts(items, Object.keys(categories)).map(([category, group]) => (
      <section key={category} className={styles.category}>
        <h4>{categoryDisplayName(category, categories[category]?.displayName ?? category)}</h4>
        {group.map(port => {
          const key = portKey(port.nodeId, port.portId)
          return (
            <PlanningPortRow
              key={key}
              port={port}
              view={view}
              units={units}
              value={draft.ports[key]}
              resourceName={entries[port.resourceId]?.displayName || port.port.id}
              ownerName={nodeName(port.nodeId)}
              ownerPosition={
                nodeId ? undefined : visibleNodes.findIndex(node => node.id === port.nodeId) + 1
              }
              supplyInput={
                port.direction === 'input' &&
                nodes.some(node => node.id === port.nodeId && node.type === 'recipeNode')
              }
              onChange={next => session.patchPort(key, next)}
              onRestore={() => session.restorePort(key)}
            />
          )
        })}
      </section>
    ))
}
