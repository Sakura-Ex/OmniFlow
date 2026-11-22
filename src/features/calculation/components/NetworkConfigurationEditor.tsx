import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { t, useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import { classNames } from '@/common/components/classNames'
import { useState } from 'react'
import { UnitSystem } from '@/common/units/UnitSystem'
import type { GraphPort } from '../graphPorts'
import { groupPlanningPorts, planningEditorView } from '../planningEditorView'
import { portKey } from '@/common/utils/portAddress'
import { usePlanningDraft } from './usePlanningDraft'
import { PlanningPortRow, type PlanningPortView } from './PlanningPortRow'
import { PlanningMachineSection } from './PlanningMachineSection'
import { PlanningOptimizationSection } from './PlanningOptimizationSection'
import { PlanningBoundarySections } from './PlanningBoundarySections'
import modal from '@/common/components/Modal.module.css'
import styles from './BoundaryEditor.module.css'

const sectionLabels = {
  machines: 'settings.machines',
  boundaries: 'settings.boundaries',
  network: 'settings.network',
  optimization: 'settings.optimization',
} as const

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
  const { nodes, environment } = inputs
  const entries = useGlobalResourceTable(state => state.entries)
  const categories = useGlobalResourceTable(state => state.categories)
  const [section, setSection] = useState<'machines' | 'boundaries' | 'network' | 'optimization'>(
    'boundaries',
  )
  const [search, setSearch] = useState('')
  const units = new UnitSystem(environment)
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
  /**
   * Group the matching ports before rendering their controls.
   * @param items - Ports retained by the caller's filters.
   * @param view - Editor section selecting the policy controls.
   * @returns Grouped controls or the section's empty state.
   */
  const renderPorts = (items: GraphPort[], view: PlanningPortView = 'boundary') => {
    return groupPlanningPorts(items, Object.keys(categories)).map(([category, group]) => (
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

  const count =
    section === 'machines'
      ? machineNodes.length
      : section === 'optimization'
        ? optimizationPorts.length
        : filteredPorts.length
  const network = (
    <>
      {renderPorts(filteredPorts, 'network')}{' '}
      {obsoletePortKeys.map(key => (
        <p key={key}>
          {t('canvas.obsolete_configuration')} {key}{' '}
          <button onClick={() => session.restorePort(key)}>{t('canvas.remove')}</button>
        </p>
      ))}
    </>
  )
  const optimization = (
    <PlanningOptimizationSection
      documentWide={!nodeId}
      policy={draft.minimizeMachines}
      onToggle={session.toggleObjective}
      onEdit={session.editObjective}
    >
      {renderPorts(optimizationPorts, 'optimization')}
    </PlanningOptimizationSection>
  )
  return (
    <div className={contained ? styles.embeddedHost : modal.overlay}>
      <section
        role={contained ? undefined : 'dialog'}
        aria-modal={contained ? undefined : true}
        aria-labelledby={contained ? undefined : 'planning-title'}
        className={classNames(
          contained ? styles.embedded : modal.panel,
          styles.dialog,
          sidebar && styles.sidebar,
        )}
        onKeyDown={event => {
          if (event.key === 'Escape' && !contained) onClose()
        }}
      >
        {!contained && (
          <header className={styles.header}>
            <div>
              <h3 id="planning-title">{title}</h3>
              {nodeId && <p>{nodeName(nodeId)}</p>}
            </div>
            <button aria-label={t('canvas.close_settings')} onClick={onClose}>
              <Icon name="close" />
            </button>
          </header>
        )}
        {!nodeId && (
          <div className={styles.toolbar}>
            <nav className={styles.sections} aria-label={t('settings.production')}>
              {(['machines', 'boundaries', 'network', 'optimization'] as const).map(item => (
                <button
                  key={item}
                  aria-current={section === item ? 'page' : undefined}
                  onClick={() => setSection(item)}
                >
                  {t(sectionLabels[item])}
                </button>
              ))}
            </nav>
            <div className={styles.search}>
              <input
                type="search"
                aria-label={t('settings.search')}
                placeholder={t('settings.search')}
                value={search}
                onChange={event => setSearch(event.target.value)}
              />
              {search && (
                <button aria-label={t('settings.clearSearch')} onClick={() => setSearch('')}>
                  <Icon name="close" />
                </button>
              )}
              <span role="status">{t('settings.matching', { count })}</span>
            </div>
          </div>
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
          {nodeId ? (
            <>
              <details className={styles.advanced}>
                <summary>{t('settings.network')}</summary>
                {network}
              </details>
              {optimizationPorts.length > 0 && (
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
          )}
        </div>
        <footer className={styles.footer}>
          <span role="status">
            {session.dirty ? t('settings.pending') : session.applied ? t('settings.applied') : ''}
          </span>
          <button
            onClick={() => {
              if (contained) session.discard()
              else onClose()
            }}
          >
            {t(contained ? 'settings.reset' : 'canvas.cancel')}
          </button>
          <button className={styles.primary} onClick={session.save}>
            {t('settings.apply')}
          </button>
        </footer>
      </section>
    </div>
  )
}
