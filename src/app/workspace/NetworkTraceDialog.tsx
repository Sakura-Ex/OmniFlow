import { captureNetworkInput } from '@/features/canvas/networkInput'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useMemo, useState } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import type { Viewport } from 'reactflow'
import { useTranslation, type UiTranslationKey } from '@/common/i18n'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { inspectNetworkTopology } from '@/features/calculation/networkTopology'
import { traceNetwork, type NetworkTraceMode } from '@/features/calculation/analysis/networkTrace'
import { applyTraceSelection, traceInputKey, traceSelectionScope } from './traceSelection'
import styles from './NetworkTraceDialog.module.css'

const modeLabels: Record<NetworkTraceMode, UiTranslationKey> = {
  upstream: 'action.selectUpstream',
  downstream: 'action.selectDownstream',
  directUpstream: 'action.selectDirectUpstream',
  directDownstream: 'action.selectDirectDownstream',
  connected: 'action.selectConnectedLine',
  between: 'action.selectBetweenNodes',
}

/** Dialog inputs supplied by the application composition layer. */
interface Props {
  mode: NetworkTraceMode
  includeGlobalBus: boolean
  viewport: Viewport
  /**
   * Request draft authorization for applying the trace selection.
   * @param action - Selection action to authorize.
   * @param cancel - Callback for a cancelled request.
   */
  request: (action: () => void, cancel?: () => void) => void
  /** Close the network trace dialog. */
  onClose: () => void
}

/** Preview relation selection without moving the view or editing document content.
 * @param props - Query mode, viewport and draft-safe commit boundary.
 * @param props.mode - Requested selection operation.
 * @param props.includeGlobalBus - Initial bus option from the menu.
 * @param props.viewport - Viewport captured when opening the modal.
 * @param props.request - Resolve drafts before committing selection.
 * @param props.onClose - Return to the canvas.
 * @returns Focus-contained query preview with explicit between-node endpoints.
 */
export function NetworkTraceDialog({ mode, includeGlobalBus, viewport, request, onClose }: Props) {
  const { t } = useTranslation()
  const setSelection = useCanvasStore(state => state.setSelection)
  const { ref: dialog, onCancel } = useModalDialog({ onRequestClose: onClose })
  const [input, setInput] = useState(() => captureNetworkInput().input)
  const { nodes } = input
  const [seeds] = useState(() => nodes.filter(node => node.selected).map(node => node.id))
  const [start, setStart] = useState(''),
    [end, setEnd] = useState('')
  const [changed, setChanged] = useState(false)
  const [includeBus, setIncludeBus] = useState(includeGlobalBus)
  const topology = useMemo(() => inspectNetworkTopology(input), [input])
  const nodesById = useMemo(() => {
    const index = new Map<string, (typeof nodes)[number]>()
    for (const node of nodes) {
      if (!index.has(node.id)) index.set(node.id, node)
    }
    return index
  }, [nodes])
  const ready = mode !== 'between' || Boolean(start && end && start !== end)
  const result = ready
    ? traceNetwork(topology, { mode, seeds, start, end, includeGlobalBus: includeBus })
    : null
  const ids = new Set(result?.nodeIds)
  const members = nodes.filter(node => ids.has(node.id))
  const bounds = document.querySelector('.react-flow')?.getBoundingClientRect()
  const scope = traceSelectionScope(members, viewport, bounds ?? { width: 0, height: 0 })
  /**
   * Resolve the display name for a node in the trace.
   * @param id - Canvas node identifier.
   * @returns Node label with the context provided by its recipe or endpoint resources.
   */
  const name = (id: string) => {
    const node = nodesById.get(id)
    const resources =
      node?.type === 'sourceNode' || node?.type === 'targetNode' ? node.data.ports : undefined
    return (
      input.recipes[id]?.machine_name ||
      node?.data.label ||
      resources?.map(port => port.id).join(' · ') ||
      id
    )
  }
  const endpoints = mode === 'between' ? seeds.filter(id => nodesById.has(id)) : []
  /**
   * Apply the trace result as the current selection after draft authorization.
   * @returns {void}
   */
  const apply = () =>
    request(() => {
      if (!result) return
      const outcome = applyTraceSelection(traceInputKey(input), result, setSelection)
      if (outcome === 'stale') {
        setInput(captureNetworkInput().input)
        setChanged(true)
        return
      }
      if (outcome === 'applied') onClose()
    })
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="trace-title"
      onCancel={onCancel}
    >
      <h2 id="trace-title">{t('trace.title')}</h2>
      <p>{t(modeLabels[mode])}</p>
      {mode === 'between' && (
        <div className={styles.endpoints}>
          <label>
            {t('workspace.source')}
            <select value={start} onChange={event => setStart(event.target.value)}>
              <option value="">{t('trace.chooseEndpoint')}</option>
              {endpoints.map(id => (
                <option key={id} value={id} disabled={id === end}>
                  {name(id)} · {id}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('workspace.target')}
            <select value={end} onChange={event => setEnd(event.target.value)}>
              <option value="">{t('trace.chooseEndpoint')}</option>
              {endpoints.map(id => (
                <option key={id} value={id} disabled={id === start}>
                  {name(id)} · {id}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <label>
        <input
          type="checkbox"
          checked={includeBus}
          onChange={event => setIncludeBus(event.target.checked)}
        />
        {t('action.includeGlobalBus')}
      </label>
      <p>{t('trace.effect')}</p>
      {changed && <p role="status">{t('trace.changed')}</p>}
      {result && (
        <div aria-live="polite">
          {!result.hasPath ? (
            <p>{t('trace.noPath')}</p>
          ) : (
            <>
              <p>{t('trace.counts', { nodes: members.length, edges: result.edgeIds.length })}</p>
              <p>{t('trace.scope', scope)}</p>
              <details>
                <summary>{t('trace.members')}</summary>
                <ul>
                  {members.map(node => (
                    <li key={node.id}>
                      {name(node.id)} · {node.id}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </div>
      )}
      {topology.issues.length > 0 && (
        <details className={styles.issues}>
          <summary>{t('trace.issues', { count: topology.issues.length })}</summary>
          <p>{t('trace.incomplete')}</p>
          <ul>
            {topology.issues.map((issue, index) => (
              <li key={index}>
                {issue.nodeId || issue.edgeId || issue.portKey}:{' '}
                {translateDiagnostic(issue.message)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <footer>
        <button onClick={onClose} autoFocus>
          {t('workspace.cancelGroupName')}
        </button>
        <button disabled={!result?.hasPath || !members.length} onClick={apply}>
          {t('trace.apply')}
        </button>
      </footer>
    </dialog>
  )
}
