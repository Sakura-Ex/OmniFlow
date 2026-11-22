import { useEffect, useRef } from 'react'
import { useTranslation } from '@/common/i18n'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { Icon } from '@/common/components/Icon'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { NetworkMemberPolicy } from '@/features/calculation/components/NetworkMemberPolicy'
import { NetworkNodeLimitDetails } from '@/features/calculation/components/NetworkNodeLimitDetails'
import type { useNetworkInspection } from './useNetworkInspection'
import styles from './NetworkOverviewPanel.module.css'
import {
  getRecipeSupplyTarget,
  type RecipeSupplyAddress,
} from '@/features/recipe-library/recipeSupply'

/** A read-only live inspector; locating members is an explicit viewport action.
 * @param props - Inspection state and workspace navigation.
 * @param props.inspection - Current port selection and derived network evidence.
 * @param props.onLocate - Focus the requested nodes without changing selection.
 * @param props.onReturn - Restore the preceding workspace view.
 * @param props.canReturn - Whether a previous view exists.
 * @param props.onFindProducer - Open a single-input supply candidate review.
 * @returns An independent panel that does not displace editor drafts.
 */
export function NetworkOverviewPanel({
  inspection,
  onLocate,
  onReturn,
  canReturn,
  onFindProducer,
}: {
  inspection: ReturnType<typeof useNetworkInspection>
  /**
   * Locate the canvas nodes represented by a network result.
   * @param ids - Identifiers of network members to show.
   */
  onLocate: (ids: string[]) => void
  /** Restore the viewport from before network inspection. */
  onReturn: () => void
  canReturn: boolean
  /**
   * Find eligible recipe producers for a material port.
   * @param address - Address of the port that needs a producer.
   */
  onFindProducer: (address: RecipeSupplyAddress) => void
}) {
  const { t } = useTranslation()
  const recipes = useRecipeStore(state => state.recipes),
    nodes = useCanvasStore(state => state.nodes)
  const entries = useGlobalResourceTable(state => state.entries)
  const { network, overview, environment, address } = inspection
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    close.current?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true })
    }
  }, [])
  /**
   * Resolve the display name of a network member.
   * @param id - Canvas node identifier.
   * @returns Recipe machine name, node label, or node identifier in fallback order.
   */
  const name = (id: string) =>
    recipes[id]?.machine_name || nodes.find(node => node.id === id)?.data.label || id
  return (
    <aside
      data-network-inspector
      className={styles.panel}
      aria-labelledby="network-title"
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          inspection.close()
        }
      }}
    >
      <header>
        <h2 id="network-title">{t('network.title')}</h2>
        <button ref={close} onClick={inspection.close} aria-label={t('common.close')}>
          <Icon name="close" />
        </button>
      </header>
      <p className={styles.hint}>{t('network.evidence')}</p>
      {!network ? (
        <p role="status">{t('network.missing')}</p>
      ) : (
        <>
          <h3>{entries[network.resourceId]?.displayName || network.resourceId}</h3>
          <p>
            {t(network.routing === 'global' ? 'canvas.global_bus' : 'network.wired')}
            {network.routing === 'global' && ` · ${network.scopeId} / ${network.busId}`}
          </p>
          <p>
            {t('network.memberCount', {
              nodes: network.nodeIds.length,
              ports: network.members.length,
              edges: network.edgeIds.length,
            })}
          </p>
          <div className={styles.actions}>
            <button onClick={() => onLocate(network.nodeIds)}>{t('network.locateAll')}</button>
            <button disabled={!canReturn} onClick={onReturn}>
              {t('action.returnView')}
            </button>
          </div>
          {network.issues.length > 0 && (
            <p role="status">{t('network.problemCount', { count: network.issues.length })}</p>
          )}
          <ul className={styles.members}>
            {network.members.map(member => {
              let canFind = false
              if (member.direction === 'input') {
                try {
                  getRecipeSupplyTarget({ nodeId: member.nodeId, portId: member.portId })
                  canFind = true
                } catch {
                  /* Keep ineligible inputs visible with their existing network evidence. */
                }
              }
              return (
                <li key={member.key} data-current={member.key === address}>
                  <div className={styles.memberHeader}>
                    <strong>{name(member.nodeId)}</strong>
                    <button onClick={() => onLocate([member.nodeId])}>{t('network.locate')}</button>
                  </div>
                  <p>
                    {t(member.direction === 'input' ? 'network.input' : 'network.output')} ·{' '}
                    {member.portId}
                  </p>
                  <NetworkMemberPolicy member={member} environment={environment} />
                  {member.direction === 'input' && (
                    <button
                      disabled={!canFind}
                      title={t('supply.targetRequirement')}
                      onClick={() =>
                        onFindProducer({ nodeId: member.nodeId, portId: member.portId })
                      }
                    >
                      {t('supply.find')}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          {network.limits.length > 0 && (
            <details>
              <summary>{t('network.nodeLimits')}</summary>
              <p>{t('network.limitEvidence')}</p>
              {network.limits.map(limit => (
                <section key={limit.nodeId}>
                  <h3>{name(limit.nodeId)}</h3>
                  <NetworkNodeLimitDetails
                    limit={limit}
                    member={network.members.find(member => member.nodeId === limit.nodeId)!}
                    environment={environment}
                  />
                </section>
              ))}
            </details>
          )}
          <details>
            <summary>{t('network.groups')}</summary>
            <ul>
              {network.groups.map(group => (
                <li key={group.groupId ?? 'ungrouped'}>
                  <strong>{group.name ?? t('workspace.ungrouped')}</strong>
                  <p>
                    {t('network.groupPorts', {
                      inputs: group.inputs.length,
                      outputs: group.outputs.length,
                    })}
                  </p>
                  {group.hasOutsideMembers && <p>{t('network.crossGroup')}</p>}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      {Boolean(overview?.issues.length) && (
        <details>
          <summary>{t('trace.issues', { count: overview!.issues.length })}</summary>
          <p>{t('trace.incomplete')}</p>
          <ul>
            {overview!.issues.map((issue, index) => (
              <li key={index}>
                {issue.nodeId || issue.edgeId || issue.portKey}:{' '}
                {translateDiagnostic(issue.message)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </aside>
  )
}
