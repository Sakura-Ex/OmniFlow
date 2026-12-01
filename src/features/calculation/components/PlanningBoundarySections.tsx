import type { ReactNode } from 'react'
import { t } from '@/common/i18n'
import type { GraphNode } from '@/common/types/graphNode'
import type { GraphPort } from '../graphPorts'
import { isConsumableFlowInput } from '../inputSupply'
import type { NetworkConfiguration } from '../networkConfig'
import styles from './BoundaryEditor.module.css'

/** Group the visible ports by their boundary role.
 * @param props - Visible planning inputs and actions for the current draft.
 * @param props.ports - Resolved ports matching the search and node scope.
 * @param props.nodes - Nodes in the current editor scope.
 * @param props.policies - Draft port semantics by persistent address.
 * @param props.focusedType - Focused node type, when the editor targets one node.
 * @param props.renderPorts - Render the category groups for a boundary section.
 * @param props.onSupply - Supply eligible unconnected inputs in the displayed group.
 * @returns Supply, other recipe inputs and remaining ports in display order.
 */
export function PlanningBoundarySections({
  ports,
  nodes,
  policies,
  focusedType,
  renderPorts,
  onSupply,
}: {
  ports: GraphPort[]
  nodes: GraphNode[]
  policies: NetworkConfiguration['ports']
  focusedType?: GraphNode['type']
  renderPorts: (ports: GraphPort[]) => ReactNode
  onSupply: (ports: GraphPort[]) => void
}) {
  const recipeIds = new Set(nodes.filter(node => node.type === 'recipeNode').map(node => node.id))
  const suppliedInputs: GraphPort[] = []
  const otherInputs: GraphPort[] = []
  const remainingPorts: GraphPort[] = []
  for (const port of ports) {
    if (port.direction !== 'input' || !recipeIds.has(port.nodeId)) remainingPorts.push(port)
    else if (isConsumableFlowInput(port, policies)) suppliedInputs.push(port)
    else otherInputs.push(port)
  }
  return (
    <>
      {suppliedInputs.length > 0 && (
        <section className={styles.group}>
          <header className={styles.groupHeader}>
            <h3>{t('canvas.input_supply')}</h3>
            <button
              title={t('canvas.only_unconnected_ordinary_inputs_without_conditions_are')}
              onClick={() => onSupply(suppliedInputs)}
            >
              {t(
                focusedType
                  ? 'canvas.provide_sufficient_supply_to_unconnected_inputs'
                  : 'settings.supplyVisible',
              )}
            </button>
          </header>
          {renderPorts(suppliedInputs)}
        </section>
      )}
      {otherInputs.length > 0 && (
        <section className={styles.group}>
          <h3>{t('settings.otherPorts')}</h3>
          {renderPorts(otherInputs)}
        </section>
      )}
      {remainingPorts.length > 0 && (
        <section className={styles.group}>
          <h3>{t(focusedType === 'recipeNode' ? 'settings.outputs' : 'settings.boundaries')}</h3>
          {renderPorts(remainingPorts)}
        </section>
      )}
    </>
  )
}
