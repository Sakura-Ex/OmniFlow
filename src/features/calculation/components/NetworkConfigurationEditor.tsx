import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { t, useTranslation } from '@/common/i18n'
import { useState } from 'react'
import { planningEditorView } from '../planningEditorView'
import { usePlanningDraft } from './usePlanningDraft'
import { PlanningMachineSection } from './PlanningMachineSection'
import { PlanningBoundarySections } from './PlanningBoundarySections'
import { PlanningAdvancedSections } from './PlanningAdvancedSections'
import { PlanningEditorShell } from './PlanningEditorShell'
import { PlanningEditorToolbar, type PlanningSection } from './PlanningEditorToolbar'
import { usePlanningPortGroups } from './usePlanningPortGroups'
import styles from './BoundaryEditor.module.css'

/**
 * Edit a supply, demand or machine locally, retaining advanced network settings.
 * @param props - Editor props.
 * @param props.nodeId - Optional node to focus.
 * @param props.onClose - Dismiss the editor.
 * @param props.embedded - Keep the editor inside the full settings page.
 * @param props.sidebar - Keep the editor in the coordinated object sidebar.
 * @returns A focused planning dialog.
 */
export function NetworkConfigurationEditor({
  nodeId,
  onClose,
  embedded,
  sidebar,
}: {
  nodeId?: string
  onClose: () => void
  embedded?: boolean
  sidebar?: boolean
}) {
  useTranslation()
  const contained = embedded || sidebar
  const session = usePlanningDraft(nodeId, contained ? undefined : onClose)
  const { inputs, draft, conflict, error } = session
  const entries = useGlobalResourceTable(state => state.entries)
  const [section, setSection] = useState<PlanningSection>('boundaries')
  const [search, setSearch] = useState('')
  const {
    focused,
    visibleNodes,
    filteredPorts,
    machineNodes,
    optimizationPorts,
    obsoletePortKeys,
    nodeName,
    portError,
  } = planningEditorView(inputs, nodeId, search, entries, draft.ports)
  const renderPorts = usePlanningPortGroups(nodeId, session, visibleNodes, nodeName)
  const title =
    focused?.type === 'sourceNode'
      ? t('canvas.supply_settings')
      : focused?.type === 'targetNode'
        ? t('canvas.demand_settings')
        : focused?.type === 'recipeNode'
          ? t('canvas.machine_settings')
          : t('canvas.production_settings')
  const displayError =
    error ??
    (conflict ? t(conflict === 'missing' ? 'workspace.missing' : 'workspace.conflict') : portError)
  const count =
    section === 'machines'
      ? machineNodes.length
      : section === 'optimization'
        ? optimizationPorts.length
        : filteredPorts.length
  return (
    <PlanningEditorShell
      embedded={embedded}
      sidebar={sidebar}
      title={title}
      subtitle={nodeId ? nodeName(nodeId) : undefined}
      dirty={session.dirty}
      applied={session.applied}
      onClose={onClose}
      onDiscard={session.discard}
      onSave={session.save}
    >
      {!nodeId && (
        <PlanningEditorToolbar
          section={section}
          onSectionChange={setSection}
          search={search}
          onSearchChange={setSearch}
          count={count}
        />
      )}
      <div className={styles.body}>
        {displayError && (
          <p role="alert" className={styles.error}>
            {translateDiagnostic(displayError)}
          </p>
        )}
        {conflict && (
          <button className={styles.subtle} onClick={session.discard}>
            {t('workspace.reload')}
          </button>
        )}
        {(nodeId || section === 'machines') &&
          machineNodes.map(node => (
            <PlanningMachineSection
              key={node.id}
              nodeId={node.id}
              title={nodeId ? t('settings.machines') : nodeName(node.id)}
              position={
                nodeId ? undefined : visibleNodes.findIndex(item => item.id === node.id) + 1
              }
              value={draft.machines[node.id]}
              onChange={changes => session.patchMachine(node.id, changes)}
            />
          ))}
        {(nodeId || section === 'boundaries') && (
          <PlanningBoundarySections
            ports={filteredPorts}
            nodes={visibleNodes}
            policies={draft.ports}
            focusedType={focused?.type}
            renderPorts={renderPorts}
            onSupply={session.supplyPorts}
          />
        )}
        <PlanningAdvancedSections
          nodeId={nodeId}
          section={section}
          count={count}
          ports={filteredPorts}
          objectivePorts={optimizationPorts}
          obsoleteKeys={obsoletePortKeys}
          renderPorts={renderPorts}
          policy={draft.minimizeMachines}
          onToggle={session.toggleObjective}
          onEdit={session.editObjective}
          onRestore={session.restorePort}
        />
      </div>
    </PlanningEditorShell>
  )
}
