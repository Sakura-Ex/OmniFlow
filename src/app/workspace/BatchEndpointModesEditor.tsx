import { useMemo, useState } from 'react'
import { useTranslation, type UiTranslationKey } from '@/common/i18n'
import { useEditorDraft } from '@/common/components/EditorDraftContext'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { classNames } from '@/common/components/classNames'
import { Combobox } from '@/common/components/Combobox'
import { documentKey } from '@/common/utils/saveBaseline'
import { buildResourceId } from '@/common/utils/resourceId'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import {
  captureEndpointModeBatch,
  type EndpointModeBatchInput,
  type EndpointModeBatchPreview,
} from '@/features/calculation/batchEndpointModes'
import type { EndpointMode } from '@/features/calculation/endpointBoundary'
import { portKey } from '@/common/utils/portAddress'
import { commitEndpointModeBatch } from './endpointModeActions'
import styles from '@/features/calculation/components/BoundaryEditor.module.css'
import batchStyles from './BatchMachineLimitsEditor.module.css'

const modeLabels: Record<EndpointMode, UiTranslationKey> = {
  unlimited: 'canvas.unlimited_supply',
  limited: 'canvas.supplyCap',
  demand: 'canvas.demand_minimum',
  exact: 'canvas.fixed_output_exact',
  maximize: 'canvas.maximize_output',
  spill: 'canvas.overflow_disposal',
  export: 'canvas.receive_surplus',
}

/** Stage endpoint modes against one accepted selection without changing resource quantities.
 * @param props - Accepted workspace selection and current document identity.
 * @param props.selection - Stable selected-node and selected-edge identity.
 * @param props.getDocumentIdentity - Read the active application document identity.
 * @returns Scope review, explicit mode choice and one reversible apply action.
 */
export function BatchEndpointModesEditor({
  selection,
  getDocumentIdentity,
}: {
  selection: string
  /** Read the active document session token. */
  getDocumentIdentity: () => unknown
}) {
  const { t } = useTranslation(),
    commit = useDocumentEdit()
  const nodes = useCanvasStore(state => state.nodes),
    edges = useCanvasStore(state => state.edges)
  const configuration = useCanvasStore(state => state.networkConfiguration),
    environment = useSettingsStore(state => state.units)
  const categories = useGlobalResourceTable(state => state.categories),
    overrides = useGlobalResourceTable(state => state.overrides),
    entries = useGlobalResourceTable(state => state.entries)
  const input = useMemo<EndpointModeBatchInput>(() => {
    const [nodeIds, edgeIds] = JSON.parse(selection || '[[],[]]') as [string[], string[]]
    return {
      nodes: nodes.map(node => ({ ...node, selected: nodeIds.includes(node.id) })),
      edges: edges.map(edge => ({ ...edge, selected: edgeIds.includes(edge.id) })),
      configuration,
      environment,
      registry: { categories, overrides, entries },
    }
  }, [selection, nodes, edges, configuration, environment, categories, overrides, entries])
  const identity = getDocumentIdentity()
  const [edit, setEdit] = useState<{
    identity: unknown
    input: EndpointModeBatchInput
    mode: EndpointMode
    preview: EndpointModeBatchPreview | null
  } | null>(null)
  const [error, setError] = useState<'stale' | 'invalid' | null>(null)
  const [applied, setApplied] = useState<{
    identity: unknown
    configuration: typeof configuration
  } | null>(null)
  const fresh = useMemo(() => {
    if (!edit) return null
    try {
      return captureEndpointModeBatch(input, edit.mode)
    } catch {
      return null
    }
  }, [input, edit])
  const changed = Boolean(
    edit &&
    edit.preview?.targets.some(target =>
      Object.entries(target.boundaries).some(
        ([portId, boundary]) =>
          documentKey(boundary) !==
          documentKey(edit.input.configuration.ports[portKey(target.nodeId, portId)]?.boundary),
      ),
    ),
  )
  const dirty = Boolean(edit && (!edit.preview || changed))
  const matches = Boolean(
    edit && identity === edit.identity && fresh && fresh.baseline === edit.preview?.baseline,
  )
  // Only an actual pending change owns a frozen review. A clean choice follows
  // authoritative updates, including undo, before the next operation is chosen.
  const session = edit && (dirty || matches) ? edit : null
  const preview = session?.preview
  const conflict = dirty && !matches
  /**
   * Resolve the display name for a skipped endpoint.
   * @param nodeId - Skipped node identifier.
   * @returns Recipe or node label, with the node identifier as fallback.
   */
  const skippedName = (nodeId: string) => {
    const node = session?.input.nodes.find(item => item.id === nodeId)
    const label =
      node?.data.label || (node?.type === 'recipeNode' ? node.data.machine_name : undefined)
    if (typeof label === 'string' && label.trim()) return label
    const ports =
      node?.type === 'sourceNode' || node?.type === 'targetNode' ? node.data.ports : undefined
    if (Array.isArray(ports)) {
      const names = ports
        .filter(
          port =>
            typeof port.category === 'string' && typeof port.id === 'string' && port.id.trim(),
        )
        .map(
          port =>
            session?.input.registry.entries[buildResourceId(port.category, port.id)]?.displayName ||
            port.id,
        )
      if (names.length) return names.join(', ')
    }
    return t(
      node?.type === 'sourceNode'
        ? 'workspace.sourceNode'
        : node?.type === 'targetNode'
          ? 'workspace.targetNode'
          : node?.type === 'recipeNode'
            ? 'workspace.recipeNode'
            : node?.type === 'splitterNode'
              ? 'workspace.splitterNode'
              : 'workspace.otherNode',
    )
  }
  /** Discard the current draft and reload eligible endpoints from the canvas. */
  const reload = () => {
    setEdit(null)
    setError(null)
    setApplied(null)
  }
  /**
   * Change the mode in the batch editor draft.
   * @param value - Mode chosen for the selected endpoints.
   */
  const changeMode = (value: string) => {
    if (!value) {
      reload()
      return
    }
    if (!(value in modeLabels)) return
    const mode = value as EndpointMode
    const captured = session?.input ?? structuredClone(input),
      owner = session?.identity ?? identity
    let next: EndpointModeBatchPreview | null = null
    try {
      next = captureEndpointModeBatch(captured, mode)
    } catch {
      /* Keep the choice visible with an explicit validation error. */
    }
    setEdit({ identity: owner, input: captured, mode, preview: next })
    setError(null)
    setApplied(null)
  }
  /**
   * Apply the prepared endpoint updates after validating the original selection.
   * @returns Whether the endpoint mode changes were accepted.
   */
  const save = () => {
    if (!session?.preview?.targets.length) {
      setError('invalid')
      return false
    }
    const result = commitEndpointModeBatch(session.preview, {
      identity: session.identity,
      getDocumentIdentity,
      commit,
    })
    if (!result.ok) {
      setError(result.reason)
      return false
    }
    setEdit(null)
    setError(null)
    setApplied({ identity, configuration: result.configuration })
    return true
  }
  useEditorDraft({ dirty, save, discard: reload })
  return (
    <section
      className={classNames(styles.dialog, styles.sidebar, batchStyles.editor)}
      aria-label={t('batchEndpoint.title')}
    >
      <form
        onSubmit={event => {
          event.preventDefault()
          save()
        }}
      >
        <div className={classNames(styles.body, batchStyles.body)}>
          <h3>{t('batchEndpoint.title')}</h3>
          <p className={styles.hint}>{t('batchEndpoint.quantityHint')}</p>
          <label>
            {t('batchEndpoint.mode')}
            <Combobox
              aria-label={t('batchEndpoint.mode')}
              value={session?.mode ?? ''}
              onChange={changeMode}
              options={[
                { value: '', label: t('batchEndpoint.choose') },
                ...Object.entries(modeLabels).map(([value, label]) => ({ value, label: t(label) })),
              ]}
            />
          </label>
          {preview && (
            <>
              <p>{t('batchEndpoint.scope', { count: preview.targets.length })}</p>
              <ul>
                {preview.targets.map(target => (
                  <li key={target.nodeId}>
                    <strong>{target.name}</strong> <small>{target.nodeId}</small> ·{' '}
                    {t('batchEndpoint.ports', { count: target.portCount })}
                  </li>
                ))}
              </ul>
              <p>{t('batchEndpoint.skipped', { count: preview.skipped.length })}</p>
              <ul>
                {preview.skipped.map(item => (
                  <li key={item.nodeId}>
                    <strong>{skippedName(item.nodeId)}</strong> <small>{item.nodeId}</small> ·{' '}
                    {t(`batchEndpoint.skip.${item.reason}`)}
                  </li>
                ))}
              </ul>
              <p>{t('batchEndpoint.skippedEdges', { count: preview.selectedEdgeIds.length })}</p>
            </>
          )}
          {(error || (session && !preview) || conflict) && (
            <p role="alert">
              {t(conflict || error === 'stale' ? 'workspace.conflict' : 'batchEndpoint.invalid')}
            </p>
          )}
          {applied &&
            applied.identity === identity &&
            applied.configuration === configuration &&
            !edit && <p role="status">{t('batchEndpoint.applied')}</p>}
        </div>
        <footer className={styles.footer}>
          <button type="button" onClick={reload}>
            {t('workspace.reload')}
          </button>
          <button
            className={styles.primary}
            type="submit"
            disabled={!preview?.targets.length || !dirty || conflict}
          >
            {t('batchEndpoint.apply', { count: preview?.targets.length ?? 0 })}
          </button>
        </footer>
      </form>
    </section>
  )
}
