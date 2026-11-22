import { t } from '@/common/i18n'
import type { GraphPort } from '../graphPorts'
import { PlanningOptimizationSection, type MachineObjective } from './PlanningOptimizationSection'
import type { PlanningSection } from './PlanningEditorToolbar'
import type { usePlanningPortGroups } from './usePlanningPortGroups'
import styles from './BoundaryEditor.module.css'

/** Present the network and optimization policies for the current planning scope.
 * @param props - Scope, section selection and draft-bound rendering inputs.
 * @param props.nodeId - Focused node ID, or undefined for the whole document.
 * @param props.section - Whole-document section currently selected.
 * @param props.count - Rows matching the current search in this scope.
 * @param props.ports - Ports matching the search and node scope.
 * @param props.objectivePorts - Matching ports carrying an optimization objective.
 * @param props.obsoleteKeys - Draft policies for ports no longer present.
 * @param props.renderPorts - Port-group renderer bound to the draft session.
 * @param props.policy - Current machine objective parameters, when enabled.
 * @param props.onToggle - Enable or clear the machine objective in the draft.
 * @param props.onEdit - Update a parameter of the current machine objective.
 * @param props.onRestore - Remove one obsolete draft port policy.
 * @returns The network and optimization sections in the scope's presentation.
 */
export function PlanningAdvancedSections({
  nodeId,
  section,
  count,
  ports,
  objectivePorts,
  obsoleteKeys,
  renderPorts,
  policy,
  onToggle,
  onEdit,
  onRestore,
}: {
  nodeId: string | undefined
  section: PlanningSection
  count: number
  ports: GraphPort[]
  objectivePorts: GraphPort[]
  obsoleteKeys: string[]
  renderPorts: ReturnType<typeof usePlanningPortGroups>
  policy?: MachineObjective
  onToggle: (enabled: boolean) => void
  onEdit: (field: keyof MachineObjective, value: number) => void
  onRestore: (key: string) => void
}) {
  const network = (
    <>
      {renderPorts(ports, 'network')}{' '}
      {obsoleteKeys.map(key => (
        <p key={key}>
          {t('canvas.obsolete_configuration')} {key}{' '}
          <button onClick={() => onRestore(key)}>{t('canvas.remove')}</button>
        </p>
      ))}
    </>
  )
  const optimization = (
    <PlanningOptimizationSection
      documentWide={!nodeId}
      policy={policy}
      onToggle={onToggle}
      onEdit={onEdit}
    >
      {renderPorts(objectivePorts, 'optimization')}
    </PlanningOptimizationSection>
  )
  return nodeId ? (
    <>
      <details className={styles.advanced}>
        <summary>{t('settings.network')}</summary>
        {network}
      </details>
      {objectivePorts.length > 0 && (
        <details className={styles.advanced}>
          <summary>{t('settings.optimization')}</summary>
          {optimization}
        </details>
      )}
    </>
  ) : (
    <>
      {section === 'network' && network}
      {section === 'optimization' && optimization}
      {count === 0 && <p className={styles.hint}>{t('settings.noMatches')}</p>}
    </>
  )
}
