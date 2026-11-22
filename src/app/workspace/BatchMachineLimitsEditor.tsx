import { useMemo, useState } from 'react'
import { useTranslation } from '@/common/i18n'
import { useEditorDraft } from '@/common/components/EditorDraftContext'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { classNames } from '@/common/components/classNames'
import { Combobox } from '@/common/components/Combobox'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import {
  captureMachineLimitBatch,
  type MachineLimitBatchPreview,
} from '@/features/calculation/batchMachineLimits'
import { commitMachineLimitBatch } from './machineLimitActions'
import styles from '@/features/calculation/components/BoundaryEditor.module.css'
import batchStyles from './BatchMachineLimitsEditor.module.css'

/** The field is untouched for mixed inputs until the user explicitly chooses one value. */
type LimitDraft = { mode: '' | 'limited' | 'unlimited'; amount: string }

/** Translate an accepted preview into form state without proposing a batch change.
 * @param preview - Current reviewed machine fields.
 * @returns Initial draft, preserving the mixed/empty state explicitly.
 */
function initialDraft(preview: MachineLimitBatchPreview | null): LimitDraft {
  const current = preview?.operatingUpper
  return current?.kind === 'common'
    ? {
        mode: current.value === null ? 'unlimited' : 'limited',
        amount: current.value === null ? '' : String(current.value),
      }
    : { mode: '', amount: '' }
}

/** Stage one operation bound for the accepted multiselection through the existing editor guard.
 * @param props - Accepted selection and application document-session identity.
 * @param props.selection - Workspace target selection, stable while a leave decision is pending.
 * @param props.getDocumentIdentity - Read the current document-session token.
 * @returns Reviewed scope, explicit upper-bound input and a single batch apply action.
 */
export function BatchMachineLimitsEditor({
  selection,
  getDocumentIdentity,
}: {
  selection: string
  /** Read the active document session token. */
  getDocumentIdentity: () => unknown
}) {
  const { t } = useTranslation()
  const commit = useDocumentEdit()
  const nodes = useCanvasStore(state => state.nodes),
    edges = useCanvasStore(state => state.edges)
  const configuration = useCanvasStore(state => state.networkConfiguration),
    recipes = useRecipeStore(state => state.recipes)
  const identity = getDocumentIdentity()
  const fresh = useMemo(() => {
    const [nodeIds, edgeIds] = JSON.parse(selection || '[[],[]]') as [string[], string[]]
    try {
      return captureMachineLimitBatch({
        nodes: nodes.map(node => ({ ...node, selected: nodeIds.includes(node.id) })),
        edges: edges.map(edge => ({ ...edge, selected: edgeIds.includes(edge.id) })),
        recipes,
        configuration,
      })
    } catch {
      return null
    }
  }, [nodes, edges, recipes, configuration, selection])
  const [edit, setEdit] = useState<{
    identity: unknown
    preview: MachineLimitBatchPreview | null
    draft: LimitDraft
  } | null>(null)
  const [error, setError] = useState<'stale' | 'invalid' | null>(null)
  const [applied, setApplied] = useState<{
    identity: unknown
    configuration: typeof configuration
  } | null>(null)
  const editedValue = edit?.draft.mode === 'unlimited' ? null : Number(edit?.draft.amount)
  const editedInvalid =
    edit?.draft.mode === 'limited' &&
    (!edit.draft.amount.trim() || !Number.isFinite(editedValue) || Number(editedValue) < 0)
  const editedCurrent = edit?.preview?.operatingUpper
  const dirty = Boolean(
    edit &&
    edit.draft.mode !== '' &&
    (editedInvalid || editedCurrent?.kind !== 'common' || editedValue !== editedCurrent.value),
  )
  const matches =
    edit &&
    identity === edit.identity &&
    (fresh?.baseline ?? null) === (edit.preview?.baseline ?? null)
  // Clean values follow the authoritative preview. Only an actual local edit
  // freezes targets, so undo does not leave a second source of current limits.
  const session =
    edit && (dirty || matches) ? edit : { identity, preview: fresh, draft: initialDraft(fresh) }
  const { draft, preview } = session
  const current = preview?.operatingUpper
  const invalid =
    draft.mode === 'limited' &&
    (!draft.amount.trim() || !Number.isFinite(Number(draft.amount)) || Number(draft.amount) < 0)
  const value = draft.mode === 'unlimited' ? null : Number(draft.amount)
  const conflict = dirty && !matches
  /** Refresh selected machine constraints and discard pending edits. */
  const reload = () => {
    setEdit(null)
    setError(null)
    setApplied(null)
  }
  /**
   * Attempt to commit the draft machine limits.
   * @returns Whether the draft was accepted.
   */
  const save = (): boolean => {
    if (!preview || invalid || !draft.mode) {
      setError('invalid')
      return false
    }
    const result = commitMachineLimitBatch(preview, value, {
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
    setApplied({
      identity: session.identity,
      configuration: result.configuration,
    })
    return true
  }
  useEditorDraft({ dirty, save, discard: reload })
  /**
   * Update the draft machine limits.
   * @param next - Next batch machine limit draft.
   */
  const set = (next: LimitDraft) => {
    setEdit({ identity: session.identity, preview, draft: next })
    setApplied(null)
    setError(null)
  }
  const targets = preview?.targets ?? []
  return (
    <section
      className={classNames(styles.dialog, styles.sidebar, batchStyles.editor)}
      aria-label={t('batchMachine.title')}
    >
      <form
        onSubmit={event => {
          event.preventDefault()
          save()
        }}
      >
        <div className={classNames(styles.body, batchStyles.body)}>
          <h3>{t('batchMachine.title')}</h3>
          <p className={styles.hint}>{t('batchMachine.scope', { count: targets.length })}</p>
          <ul>
            {targets.map(target => (
              <li key={target.nodeId}>
                <strong>{target.name}</strong> <small>{target.nodeId}</small>
              </li>
            ))}
          </ul>
          <p className={styles.hint}>
            {t('batchMachine.skippedNodes', { count: preview?.skippedNodeIds.length ?? 0 })}
          </p>
          <p className={styles.hint}>
            {t('batchMachine.skippedEdges', { count: preview?.selectedEdgeIds.length ?? 0 })}
          </p>
          {!conflict && (
            <p>
              {current?.kind === 'common'
                ? t('batchMachine.common', {
                    value:
                      current.value === null ? t('batchMachine.unlimited') : String(current.value),
                  })
                : t(current?.kind === 'mixed' ? 'batchMachine.mixed' : 'batchMachine.empty')}
            </p>
          )}
          <p className={styles.hint}>{t('batchMachine.unitHint')}</p>
          <div className={styles.fields}>
            <label>
              {t('batchMachine.upper')}
              <Combobox
                aria-label={t('batchMachine.upper')}
                value={draft.mode}
                onChange={mode => set({ ...draft, mode: mode as LimitDraft['mode'] })}
                options={[
                  { value: '', label: t('batchMachine.choose') },
                  { value: 'limited', label: t('batchMachine.limited') },
                  { value: 'unlimited', label: t('batchMachine.unlimited') },
                ]}
              />
            </label>
            {draft.mode === 'limited' && (
              <label>
                {t('batchMachine.amount')}
                <input
                  type="number"
                  min="0"
                  step="any"
                  aria-label={t('batchMachine.amount')}
                  aria-invalid={invalid}
                  value={draft.amount}
                  onChange={event => set({ ...draft, amount: event.target.value })}
                />
              </label>
            )}
          </div>
          {(error || invalid || !preview || conflict) && (
            <p role="alert">
              {t(conflict || error === 'stale' ? 'workspace.conflict' : 'batchMachine.invalid')}
            </p>
          )}
          {applied &&
            applied.identity === identity &&
            applied.configuration === configuration &&
            !dirty && <p role="status">{t('batchMachine.applied')}</p>}
        </div>
        <footer className={styles.footer}>
          <button type="button" onClick={reload}>
            {t('workspace.reload')}
          </button>
          <button
            className={styles.primary}
            type="submit"
            disabled={!targets.length || !dirty || invalid || !draft.mode || conflict}
          >
            {t('batchMachine.apply', { count: targets.length })}
          </button>
        </footer>
      </form>
    </section>
  )
}
