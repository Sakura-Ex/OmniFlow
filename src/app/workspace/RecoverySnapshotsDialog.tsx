import type {
  DocumentEditCancellation,
  RequestDocumentEdit,
} from '@/common/types/documentOperation'
import { runAuthorizedDocumentOperation } from '../document/authorizedDocumentOperation'
import { useEffect, useRef, useState } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import { generateId } from '@/common/utils/id'
import { documentKey } from '@/common/utils/saveBaseline'
import { captureDocument } from '@/features/file-io/captureDocument'
import {
  getDocumentRecovery,
  listDocumentRecovery,
  saveDocumentRecovery,
  type DocumentRecoveryRecord,
} from '@/features/file-io/documentRecovery'
import type { PersistedCanvasDocument } from '@/features/file-io/canvasDocument'
import styles from './ConstraintTrialDialog.module.css'

/** Inspect independent recovery inputs before replacing the current committed document.
 * @param props - Application draft arbitration, document identity and transactional application.
 * @param props.request - Resolve active drafts before taking backups or applying inputs.
 * @param props.operationSignal - Invalidate work when the application guard resets.
 * @param props.getDocumentIdentity - Distinguish replacements even when their content is identical.
 * @param props.onApply - Synchronously apply validated inputs as one undoable edit.
 * @param props.onClose - Dismiss the modal without changing the document.
 * @returns Recovery records with explicit, backup-protected restoration.
 */
export function RecoverySnapshotsDialog({
  request,
  operationSignal,
  getDocumentIdentity,
  onApply,
  onClose,
}: {
  request: RequestDocumentEdit
  operationSignal?: AbortSignal
  /** Read the active document session token. */
  getDocumentIdentity: () => unknown
  /**
   * Replace the current workspace with the recovered document.
   * @param document - Document decoded from the recovery snapshot.
   */
  onApply: (document: PersistedCanvasDocument) => void
  /** Close the recovery snapshot picker. */
  onClose: () => void
}) {
  const { t, locale } = useTranslation()
  const operationLifetime = useRef(new AbortController())
  const lifetime = useRef({
    active: false,
    read: 0,
    operation: 0,
    busy: false,
    selected: '',
    restoreFocus: true,
  })
  const [records, setRecords] = useState<DocumentRecoveryRecord[]>([])
  const [issues, setIssues] = useState(0)
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /**
   * Read the available recovery records and their display metadata.
   * @returns Promise that settles after publishing the current list or its error.
   */
  const readRecords = () => {
    const state = lifetime.current,
      read = ++state.read
    return listDocumentRecovery()
      .then(result => {
        if (state.active && read === state.read) {
          setRecords(result.records)
          setIssues(result.issues.length)
        }
      })
      .catch((failure: unknown) => {
        if (state.active && read === state.read) setError(String(failure))
      })
      .finally(() => {
        if (state.active && read === state.read) setLoading(false)
      })
  }
  /** Reload recovery records and clear the previous load error. */
  const refresh = () => {
    setLoading(true)
    setError('')
    void readRecords()
  }
  useEffect(() => {
    const state = lifetime.current
    state.active = true
    operationLifetime.current = new AbortController()
    void readRecords()
    return () => {
      state.active = false
      ++state.read
      ++state.operation
      operationLifetime.current.abort()
    }
    // The first read belongs to this modal lifetime; user refreshes have their own generation.
  }, [])
  // Owner invalidation precedes modal cleanup; draft cancellation can yield focus without a render.
  const { ref: dialog, onCancel } = useModalDialog({
    /** Close the recovery picker through its current cancellation rules. */
    onRequestClose: () => {
      if (!lifetime.current.busy) onClose()
    },
    /**
     * Restore focus to the prior element or recovery fallback.
     * @param previous - Element focused before the picker opened.
     * @returns Previous focus target if the dialog still owns restoration, otherwise null.
     */
    restoreFocus: previous => (lifetime.current.restoreFocus ? previous : null),
  })
  const selected = records.find(record => record.id === selectedId)
  /**
   * Select a recovery snapshot for preview and possible restore.
   * @param id - Recovery record identifier.
   */
  const select = (id: string) => {
    lifetime.current.selected = id
    setSelectedId(id)
    setError('')
  }
  /**
   * Return to the editor after a recovery request is cancelled.
   * @param reason - Edit guard cancellation reason.
   */
  const returnToEditor = (reason: DocumentEditCancellation = 'cancelled') => {
    if (
      !lifetime.current.active ||
      !['cancelled', 'save-failed', 'discard-failed'].includes(reason)
    )
      return
    // The draft guard owns focus on cancellation; release the native top layer now
    // and prevent later unmount cleanup from returning to the file-menu trigger.
    lifetime.current.restoreFocus = false
    dialog.current?.close()
    onClose()
  }
  /** Start recovery for the selected snapshot, with verification before applying it. */
  const restore = () => {
    if (!selected || lifetime.current.busy) return
    const source = selected,
      sourceKey = documentKey(selected),
      requestedIdentity = getDocumentIdentity()
    request(
      () => {
        const state = lifetime.current
        if (!state.active || state.busy || state.selected !== source.id) return
        if (requestedIdentity !== getDocumentIdentity()) {
          setError(t('recovery.changed'))
          return
        }
        let current: PersistedCanvasDocument, baseline: string
        try {
          current = captureDocument()
          baseline = documentKey(current)
        } catch (failure) {
          setError(String(failure))
          return
        }
        state.busy = true
        setBusy(true)
        setError('')
        ++state.read
        setLoading(false)
        const operation = ++state.operation,
          identity = getDocumentIdentity()
        /**
         * Check whether the restore request and its selected snapshot are still current.
         * @returns Whether the request, selection, document session, and target document still match.
         */
        const valid = () =>
          !operationSignal?.aborted &&
          state.active &&
          state.operation === operation &&
          state.selected === source.id &&
          identity === getDocumentIdentity() &&
          documentKey(captureDocument()) === baseline
        /** Reject recovery when the selection or active document no longer matches. */
        const verify = () => {
          if (!valid()) throw new Error(t('recovery.changed'))
        }
        /**
         * Read the source selected for restoring the document.
         * @returns Fresh recovery record verified against the captured source key.
         */
        const readSource = async () => {
          const fresh = await getDocumentRecovery(source.id)
          verify()
          if (!fresh || documentKey(fresh) !== sourceKey)
            throw new Error(t('recovery.sourceChanged'))
          return fresh
        }
        /**
         * Apply the decoded document after the final identity check.
         * @returns Promise that settles after the authorized restore operation.
         */
        const apply = async () => {
          const result = await runAuthorizedDocumentOperation(request, {
            signal: operationSignal
              ? AbortSignal.any([operationSignal, operationLifetime.current.signal])
              : operationLifetime.current.signal,
            verify,
            /**
             * Read and validate the snapshot before handing off a synchronous restore.
             * @param ready - Callback accepting the prepared restore.
             * @returns Promise that settles once the verified restore callback is ready.
             */
            prepare: async ready => {
              const fresh = await readSource()
              ready(() => {
                onApply(fresh.document)
                onClose()
              })
            },
          })
          if (result.status === 'cancelled') returnToEditor(result.reason)
        }
        void (async () => {
          try {
            await readSource()
            const now = new Date().toISOString()
            const saved = await saveDocumentRecovery({
              id: generateId(),
              createdAt: now,
              updatedAt: now,
              reason: 'before_restore',
              revision: 0,
              document: current,
            })
            verify()
            if (saved === 'stale') throw new Error(t('recovery.backupFailed'))
            await apply()
          } catch (failure) {
            if (state.active && state.operation === operation) setError(String(failure))
          } finally {
            if (state.active && state.operation === operation) {
              state.busy = false
              setBusy(false)
            }
          }
        })()
      },
      returnToEditor,
      operationSignal
        ? AbortSignal.any([operationSignal, operationLifetime.current.signal])
        : operationLifetime.current.signal,
    )
  }
  /**
   * Format a recovery snapshot timestamp for the active locale.
   * @param value - Persisted timestamp.
   * @returns Localized date and time.
   */
  const date = (value: string) => new Date(value).toLocaleString(locale)
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="recovery-title"
      onCancel={onCancel}
    >
      <h2 id="recovery-title">{t('recovery.title')}</h2>
      <p>{t('recovery.scope')}</p>
      <button
        disabled={busy || loading}
        onClick={() => {
          refresh()
        }}
      >
        {t('recovery.refresh')}
      </button>
      {loading && <p role="status">{t('recovery.loading')}</p>}
      {error && <p role="alert">{error}</p>}
      {issues > 0 && <p role="alert">{t('recovery.damaged', { count: issues })}</p>}
      {!loading && !error && !records.length && <p>{t('recovery.empty')}</p>}
      <label>
        {t('recovery.choose')}
        <select disabled={busy} value={selectedId} onChange={event => select(event.target.value)}>
          <option value="">{t('recovery.choose')}</option>
          {selectedId && !selected && <option value={selectedId}>{t('recovery.missing')}</option>}
          {records.map((record, index) => (
            <option value={record.id} key={record.id}>
              {index + 1}. {date(record.updatedAt)} ·{' '}
              {t(record.reason === 'automatic' ? 'recovery.automatic' : 'recovery.beforeRestore')}
            </option>
          ))}
        </select>
      </label>
      {selectedId && !selected && <p role="alert">{t('recovery.sourceChanged')}</p>}
      {selected && (
        <section aria-label={t('recovery.preview')}>
          <h3>{t('recovery.preview')}</h3>
          <p>
            {t('recovery.counts', {
              nodes: selected.document.ui.nodes.length,
              edges: selected.document.ui.edges.length,
              groups: selected.document.ui.groups.length,
              tps: selected.document.environment.ticksPerSecond,
            })}
          </p>
          <p>
            {t('recovery.created', { date: date(selected.createdAt) })}
            <br />
            {t('recovery.updated', { date: date(selected.updatedAt) })}
          </p>
        </section>
      )}
      <footer>
        <button disabled={busy} onClick={onClose}>
          {t('common.close')}
        </button>
        <button disabled={!selected || busy || loading} onClick={restore}>
          {t(busy ? 'recovery.restoring' : 'recovery.restore')}
        </button>
      </footer>
    </dialog>
  )
}
