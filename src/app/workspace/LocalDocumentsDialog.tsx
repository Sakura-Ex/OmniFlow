import { useEffect, useRef, useState } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import { hideLocalDocumentFromRecent, listLocalDocuments } from '@/features/file-io/localDocuments'
import styles from './ConstraintTrialDialog.module.css'

/** Supported local-document tasks, sharing one explicit selection and feedback surface. */
export type LocalDocumentsMode = 'saveAs' | 'open' | 'recent'
/** Validated detached record returned by the local-document domain. */
type LocalDocument = Awaited<ReturnType<typeof listLocalDocuments>>['records'][number]

/** Save independent local copies or inspect stored documents before opening them.
 * @param props - Local-document task and application-owned save/replacement callbacks.
 * @param props.mode - Save a copy, browse all documents or show recent documents.
 * @param props.onSaveAs - Save the current committed document under the supplied name.
 * @param props.onOpen - Open a selected identity; false means replacement was declined.
 * @param props.onOpenSavedSlot - Open the original single local save when available.
 * @param props.onClose - Dismiss this dialog without changing the current document.
 * @returns A native dialog with validated naming or document preview.
 */
export function LocalDocumentsDialog({
  mode,
  onSaveAs,
  onOpen,
  onOpenSavedSlot,
  onClose,
}: {
  mode: LocalDocumentsMode
  /**
   * Save the current document under a local name.
   * @param name - Name to display in the local document picker.
   * @returns Promise that settles after saving.
   */
  onSaveAs: (name: string) => Promise<void>
  /**
   * Load the chosen local document.
   * @param id - Local persistence record identifier.
   * @param signal - Signal that is aborted when the request stops being current.
   * @returns Promise that resolves to whether the document was opened.
   */
  onOpen: (id: string, signal?: AbortSignal) => Promise<boolean>
  /** Load the standalone saved document slot. */
  onOpenSavedSlot?: () => boolean
  /** Close the local document picker. */
  onClose: () => void
}) {
  const { t, locale } = useTranslation()
  const opening = useRef(new AbortController())
  const lifetime = useRef({ active: false, busy: false, operation: 0, read: 0 })
  const [name, setName] = useState('')
  const [records, setRecords] = useState<LocalDocument[]>([])
  const [issues, setIssues] = useState(0)
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(mode !== 'saveAs')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /**
   * Read local document records for display in the picker.
   * @returns Promise that settles after the current list request has published its result.
   */
  const readRecords = () => {
    const state = lifetime.current,
      read = ++state.read
    return listLocalDocuments()
      .then(result => {
        if (state.active && read === state.read) {
          setRecords(result.records)
          setIssues(result.issues.length)
        }
      })
      .catch((failure: unknown) => {
        if (state.active && read === state.read)
          setError(failure instanceof Error ? failure.message : String(failure))
      })
      .finally(() => {
        if (state.active && read === state.read) setLoading(false)
      })
  }
  useEffect(() => {
    const state = lifetime.current
    state.active = true
    opening.current = new AbortController()
    if (mode !== 'saveAs') void readRecords()
    return () => {
      state.active = false
      ++state.read
      ++state.operation
      opening.current.abort()
    }
    // Each mounted dialog owns one task; the application remounts when switching tasks.
  }, [mode])
  // Invalidate the task and abort opening before modal cleanup restores the trigger.
  const { ref: dialog, onCancel } = useModalDialog({
    /** Close the dialog through the current operation’s dismissal rules. */
    onRequestClose: () => {
      if (!lifetime.current.busy) onClose()
    },
  })
  /**
   * Run a dialog action while preventing concurrent requests.
   * @param action - Operation on the selected local document.
   * @returns Promise that settles after the action and the dialog status update.
   */
  const run = async (action: (current: () => boolean) => void | Promise<void>) => {
    const state = lifetime.current
    if (!state.active || state.busy) return
    state.busy = true
    const operation = ++state.operation
    ++state.read
    /**
     * Check whether an asynchronous dialog operation is still current.
     * @returns Whether the dialog is active and the operation token still matches.
     */
    const current = () => state.active && operation === state.operation
    setBusy(true)
    setError('')
    setLoading(false)
    try {
      await action(current)
    } catch (failure) {
      if (current()) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (current()) {
        state.busy = false
        setBusy(false)
      }
    }
  }
  const visible = records.flatMap(record => {
    const timestamp = mode === 'recent' ? record.openedAt : record.updatedAt
    return timestamp === null ? [] : [{ record, timestamp }]
  })
  if (mode === 'recent')
    visible.sort(
      (a, b) => b.timestamp.localeCompare(a.timestamp) || a.record.id.localeCompare(b.record.id),
    )
  const selected = visible.find(({ record }) => record.id === selectedId)?.record
  const validName = name.trim().length > 0 && name.trim().length <= 200
  /**
   * Format a persisted document timestamp for the current locale.
   * @param value - Persisted timestamp.
   * @returns Localized date and time.
   */
  const date = (value: string) => new Date(value).toLocaleString(locale)
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="local-documents-title"
      onCancel={onCancel}
    >
      <h2 id="local-documents-title">{t(`localDocument.${mode}`)}</h2>
      <p>
        {t(
          mode === 'saveAs'
            ? 'localDocument.saveScope'
            : mode === 'recent'
              ? 'localDocument.recentScope'
              : 'localDocument.openScope',
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      {mode === 'saveAs' ? (
        <label>
          {t('localDocument.name')}
          <input
            autoFocus
            value={name}
            maxLength={200}
            disabled={busy}
            onChange={event => setName(event.target.value)}
          />
        </label>
      ) : (
        <>
          {mode === 'open' && onOpenSavedSlot && (
            <p>
              <button
                disabled={busy}
                onClick={() => {
                  void run(current => {
                    const opened = onOpenSavedSlot()
                    if (current() && opened) onClose()
                  })
                }}
              >
                {t('localDocument.openSavedSlot')}
              </button>{' '}
              {t('localDocument.savedSlotScope')}
            </p>
          )}
          <button
            disabled={busy || loading}
            onClick={() => {
              if (!lifetime.current.busy) {
                setLoading(true)
                setError('')
                void readRecords()
              }
            }}
          >
            {t('localDocument.refresh')}
          </button>
          {loading && <p role="status">{t('localDocument.loading')}</p>}
          {issues > 0 && <p role="alert">{t('localDocument.damaged', { count: issues })}</p>}
          {!loading && !error && visible.length === 0 && (
            <p>{t(mode === 'recent' ? 'localDocument.noRecent' : 'localDocument.empty')}</p>
          )}
          <label>
            {t('localDocument.choose')}
            <select
              autoFocus
              disabled={busy || loading}
              value={selectedId}
              onChange={event => {
                setSelectedId(event.target.value)
                setError('')
              }}
            >
              <option value="">{t('localDocument.choose')}</option>
              {selectedId && !selected && (
                <option value={selectedId}>{t('localDocument.missing')}</option>
              )}
              {visible.map(({ record, timestamp }, index) => (
                <option key={record.id} value={record.id}>
                  {index + 1}. {record.name} · {date(timestamp)}
                </option>
              ))}
            </select>
          </label>
          {selectedId && !selected && <p role="alert">{t('localDocument.missing')}</p>}
          {selected && (
            <section aria-label={t('localDocument.preview')}>
              <h3>{selected.name}</h3>
              <p>
                {t('localDocument.counts', {
                  nodes: selected.document.ui.nodes.length,
                  edges: selected.document.ui.edges.length,
                  groups: selected.document.ui.groups.length,
                })}
              </p>
              <p>{t('localDocument.updated', { date: date(selected.updatedAt) })}</p>
            </section>
          )}
          {mode === 'recent' && (
            <button
              disabled={!selected || busy || loading}
              onClick={() => {
                if (!selected) return
                const id = selected.id
                void run(async current => {
                  await hideLocalDocumentFromRecent(id)
                  if (current()) {
                    setRecords(previous =>
                      previous.map(record =>
                        record.id === id ? { ...record, openedAt: null } : record,
                      ),
                    )
                    setSelectedId('')
                  }
                })
              }}
            >
              {t('localDocument.removeRecent')}
            </button>
          )}
        </>
      )}
      {busy && <p role="status">{t('localDocument.working')}</p>}
      <footer>
        <button disabled={busy} onClick={onClose}>
          {t('common.close')}
        </button>
        {mode === 'saveAs' ? (
          <button
            disabled={!validName || busy}
            onClick={() => {
              if (!validName) return
              void run(async current => {
                await onSaveAs(name.trim())
                if (current()) onClose()
              })
            }}
          >
            {t('localDocument.save')}
          </button>
        ) : (
          <button
            disabled={!selected || busy || loading}
            onClick={() => {
              if (!selected) return
              const id = selected.id
              void run(async current => {
                const opened = await onOpen(id, opening.current.signal)
                if (current() && opened) onClose()
              })
            }}
          >
            {t('localDocument.openSelected')}
          </button>
        )}
      </footer>
    </dialog>
  )
}
