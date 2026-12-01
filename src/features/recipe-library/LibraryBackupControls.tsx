import { useEffect, useRef, useState } from 'react'
import { useTranslation } from '@/common/i18n'
import { readRecipeLibrary } from './library'
import {
  commitLibraryRestore,
  exportRecipeLibrary,
  LIBRARY_BACKUP_LIMITS,
  parseLibraryBackup,
  previewLibraryExport,
  previewLibraryRestore,
  type LibraryRestoreDecision,
  type LibraryRestorePreview,
} from './libraryBackup'
import styles from './RecipeLibraryPanel.module.css'
import { LibraryRecipeComparison } from './LibraryRecipeComparison'

/** Keep backup restore separate from canvas changes and ordinary recipe-package import.
 * @param props - Catalog refresh after a committed merge.
 * @param props.onRestored - Invalidate other previews and reload the library.
 * @param props.onBusyChange - Lock neighboring library operations during backup work.
 * @returns Export and reviewed, atomic restore controls.
 */
export function LibraryBackupControls({
  onRestored,
  onBusyChange,
}: {
  onRestored: () => Promise<void>
  onBusyChange?: (busy: boolean) => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<LibraryRestorePreview>()
  const [decisions, setDecisions] = useState<Record<string, LibraryRestoreDecision>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [partialExport, setPartialExport] = useState<{
    content: string
    review: ReturnType<typeof previewLibraryExport>
  }>()
  const lifetime = useRef<{ busy: boolean } | null>(null)
  const notifyBusy = useRef(onBusyChange)
  useEffect(() => {
    notifyBusy.current = onBusyChange
  }, [onBusyChange])
  useEffect(() => {
    const state = { busy: false }
    lifetime.current = state
    return () => {
      lifetime.current = null
      if (state.busy) {
        state.busy = false
        notifyBusy.current?.(false)
      }
    }
  }, [])
  /**
   * Run a backup operation while preventing concurrent actions in this panel.
   * @param action - Receives a check for the lifetime in which this operation started.
   * @returns A promise that settles after busy state is released.
   */
  const run = async (action: (isCurrent: () => boolean) => void | Promise<void>) => {
    const state = lifetime.current
    if (!state || state.busy) return
    const isCurrent = () => lifetime.current === state
    state.busy = true
    notifyBusy.current?.(true)
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await action(isCurrent)
    } catch (cause) {
      if (isCurrent()) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (isCurrent()) {
        state.busy = false
        setBusy(false)
        notifyBusy.current?.(false)
      }
    }
  }
  /**
   * Replace the backup text and clear the preview and feedback tied to its previous contents.
   * @param value - New backup text.
   */
  const changeText = (value: string) => {
    setText(value)
    setPreview(undefined)
    setStatus('')
    setError('')
  }
  /**
   * Download the backup JSON under a timestamped filename using a temporary object URL.
   * @param content - Serialized library backup.
   */
  const download = (content: string) => {
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
    const link = document.createElement('a')
    try {
      link.href = url
      link.download = `omniflow-library-${Date.now()}.json`
      document.body.appendChild(link)
      link.click()
      setStatus(t('library.backupDownloaded'))
      setPartialExport(undefined)
    } finally {
      link.remove()
      URL.revokeObjectURL(url)
    }
  }
  return (
    <details>
      <summary>{t('library.backup')}</summary>
      <p>{t('library.backupHint')}</p>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {status && <p role="status">{status}</p>}
      <fieldset disabled={busy}>
        <button
          type="button"
          onClick={() =>
            void run(async isCurrent => {
              setPartialExport(undefined)
              const review = previewLibraryExport(await readRecipeLibrary())
              const content = exportRecipeLibrary(review.snapshot)
              if (!isCurrent()) return
              if (review.excluded.length || review.orphanIds.length)
                setPartialExport({ content, review })
              else download(content)
            })
          }
        >
          {t('library.exportBackup')}
        </button>
        {partialExport && (
          <div role="alert">
            <p>
              {t('library.partialBackup', { count: partialExport.review.snapshot.entries.length })}
            </p>
            <ul>
              {partialExport.review.excluded.map((issue, index) => (
                <li key={index}>
                  <code>{issue.key}</code>: {issue.message}
                </li>
              ))}
            </ul>
            {partialExport.review.orphanIds.length > 0 && (
              <p>
                {t('library.orphansExcluded')}: {partialExport.review.orphanIds.join(', ')}
              </p>
            )}
            <button
              type="button"
              onClick={() =>
                void run(() => {
                  download(partialExport.content)
                })
              }
            >
              {t('library.downloadHealthy')}
            </button>
            <button type="button" onClick={() => setPartialExport(undefined)}>
              {t('library.cancelPreview')}
            </button>
          </div>
        )}
        <label>
          {t('library.backupFile')}
          <input
            type="file"
            accept=".json,application/json"
            onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file)
                void run(async isCurrent => {
                  if (file.size > LIBRARY_BACKUP_LIMITS.bytes)
                    throw new Error(t('library.backupTooLarge'))
                  const content = await file.text()
                  if (isCurrent()) changeText(content)
                })
            }}
          />
        </label>
        <label>
          {t('library.backupJson')}
          <textarea rows={5} value={text} onChange={event => changeText(event.target.value)} />
        </label>
        <button
          type="button"
          disabled={!text.trim()}
          onClick={() =>
            void run(async isCurrent => {
              setPreview(undefined)
              const incoming = parseLibraryBackup(text)
              const plan = previewLibraryRestore(incoming, await readRecipeLibrary())
              if (!isCurrent()) return
              setPreview(plan)
              setDecisions(
                Object.fromEntries(
                  plan.rows
                    .filter(row => row.status === 'new' || row.status === 'reuse')
                    .map(row => [row.key, 'accept']),
                ),
              )
            })
          }
        >
          {t('library.previewRestore')}
        </button>
        {preview && (
          <div>
            <p>
              {t('library.restoreSummary', {
                total: preview.entryIds.length,
                added: preview.additions.length,
                current: preview.rows.length,
              })}
            </p>
            {preview.rows.map(row => (
              <div className={styles.card} key={row.key}>
                <strong>{row.incoming.name}</strong>
                <span>
                  {t('library.source', {
                    source: row.incoming.sourceName ?? row.incoming.sourceId,
                  })}
                </span>
                <span>{t(`library.${row.status}`)}</span>
                {row.status === 'repair' && <p>{t('library.repairHint')}</p>}
                {(row.status === 'conflict' || row.status === 'repair') && (
                  <LibraryRecipeComparison current={row.existing} incoming={row.incoming} />
                )}
                <select
                  aria-label={row.incoming.name}
                  value={decisions[row.key] ?? ''}
                  onChange={event =>
                    setDecisions({
                      ...decisions,
                      [row.key]: event.target.value as LibraryRestoreDecision,
                    })
                  }
                >
                  <option value="" disabled>
                    —
                  </option>
                  <option value="accept">{t('library.useBackup')}</option>
                  {row.existing && <option value="keep">{t('library.keepLocal')}</option>}
                </select>
              </div>
            ))}
            <button
              type="button"
              disabled={preview.rows.some(row => !decisions[row.key])}
              onClick={() =>
                void run(async isCurrent => {
                  const ids = await commitLibraryRestore(preview, decisions)
                  if (!isCurrent()) return
                  setStatus(t('library.restored', { count: ids.length }))
                  setPreview(undefined)
                  try {
                    await onRestored()
                  } catch (cause) {
                    if (isCurrent())
                      setError(
                        t('library.refreshFailed', {
                          error: cause instanceof Error ? cause.message : String(cause),
                        }),
                      )
                  }
                })
              }
            >
              {t('library.restore')}
            </button>
          </div>
        )}
      </fieldset>
      {busy && <p role="status">{t('library.working')}</p>}
    </details>
  )
}
