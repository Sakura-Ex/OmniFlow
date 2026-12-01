import { useState } from 'react'
import { useTranslation } from '@/common/i18n'
import { parseRecipePackage, RECIPE_PACKAGE_LIMITS, type RecipeImportIssue } from './recipePackage'
import {
  commitRecipeImport,
  currentLibraryEntries,
  previewLibraryHistoryRestore as previewHistory,
  previewRecipeImport,
  readRecipeLibrary,
  type RecipeImportDecision,
  type RecipeImportPreview,
} from './library'
import { previewRecipeInstantiation, type RecipeInstantiationPlan } from './instantiation'
import styles from './RecipeLibraryPanel.module.css'
import { LibraryBackupControls } from './LibraryBackupControls'
import { LibraryRecipeComparison } from './LibraryRecipeComparison'
import { LibraryImportDraft } from './LibraryImportDraft'
import { LibraryRecipeList } from './LibraryRecipeList'
import { useRecipeLibraryOperations } from './useRecipeLibraryOperations'

/** Delegate canvas changes to the application transaction. */
interface RecipeLibraryPanelProps {
  onInstantiate: (plan: RecipeInstantiationPlan) => Promise<void>
  getPosition: () => { x: number; y: number }
}

/** Keep import drafts and library writes separate from undoable canvas insertion.
 * @param props - Application-owned insertion transaction and viewport position.
 * @param props.onInstantiate - Commit reviewed nodes as one undoable edit.
 * @param props.getPosition - Read the desired canvas origin.
 * @returns Local catalog, import review and detached node preview.
 */
export function RecipeLibraryPanel({ onInstantiate, getPosition }: RecipeLibraryPanelProps) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<RecipeImportPreview>()
  const [historyPreview, setHistoryPreview] = useState<ReturnType<typeof previewHistory>>()
  const [issues, setIssues] = useState<RecipeImportIssue[]>([])
  const [decisions, setDecisions] = useState<Record<string, RecipeImportDecision>>({})
  const [excludeInvalid, setExcludeInvalid] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [adoptTicks, setAdoptTicks] = useState(false)
  const [plan, setPlan] = useState<RecipeInstantiationPlan>()
  const {
    library,
    catalogError,
    busy,
    backupBusy,
    error,
    status,
    setStatus,
    run,
    reload,
    refreshAfterCommit,
    changeBackupBusy,
  } = useRecipeLibraryOperations()
  /**
   * Replace import text and clear the preview, validation issues, and status from the previous text.
   * @param value - New recipe package text.
   */
  const changeText = (value: string) => {
    setText(value)
    setPreview(undefined)
    setIssues([])
    setStatus('')
  }
  /** Read a selected package within the visible panel operation.
   * @param file - Selected package file.
   * @returns No value. The panel reports the outcome.
   */
  const chooseImportFile = (file: File) =>
    void run(async current => {
      if (file.size > RECIPE_PACKAGE_LIMITS.bytes) throw new Error(t('library.fileTooLarge'))
      const content = await file.text()
      if (current()) changeText(content)
    })

  /** Validate the current draft against a fresh catalog baseline.
   * @returns No value. The panel publishes the reviewed preview.
   */
  const previewImport = () =>
    void run(async current => {
      const result = parseRecipePackage(text)
      setIssues(result.issues)
      setExcludeInvalid(false)
      setPreview(undefined)
      if (!result.package) return
      const snapshot = await reload()
      if (!current()) return
      const next = previewRecipeImport(result.package, result.issues, snapshot)
      setPreview(next)
      // Conflicts require an explicit choice before saving.
      setDecisions(
        Object.fromEntries(
          next.rows
            .filter(row => row.status === 'new' || row.status === 'reuse')
            .map(row => [row.recipeId, 'accept']),
        ),
      )
    })

  /** Commit the reviewed draft and refresh the catalog after durable acknowledgement.
   * @returns No value. The panel reports the durable result.
   */
  const commitImport = () =>
    void run(async current => {
      if (!preview) return
      const ids = await commitRecipeImport(preview, decisions, excludeInvalid)
      if (!current()) return
      setPlan(undefined)
      setSelected([])
      setHistoryPreview(undefined)
      setPreview(undefined)
      setStatus(t('library.saved', { count: ids.length }))
      await refreshAfterCommit(current)
    })

  /** Review a retained version against the latest catalog.
   * @param id - Retained entry identity.
   * @returns No value. The panel publishes the history preview.
   */
  const previewRetainedEntry = (id: string) =>
    void run(async current => {
      const snapshot = await reload()
      if (!current()) return
      setHistoryPreview(previewHistory(id, snapshot))
    })

  return (
    <section className={styles.panel} aria-label={t('library.title')}>
      <p>{t('library.scope')}</p>
      {catalogError && (
        <p role="alert" className={styles.error}>
          {catalogError}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {status && <p role="status">{status}</p>}
      {!!library.issues.length && (
        <div role="alert">
          <p>{t('library.damagedHint')}</p>
          <ul>
            {library.issues.map((issue, index) => (
              <li key={index}>
                <code>
                  {issue.kind}: {issue.key}
                </code>{' '}
                — {issue.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      <fieldset disabled={busy || backupBusy}>
        <LibraryBackupControls
          onBusyChange={changeBackupBusy}
          onRestored={async () => {
            setSelected([])
            setPlan(undefined)
            setPreview(undefined)
            setHistoryPreview(undefined)
            setIssues([])
            setStatus('')
            await reload()
          }}
        />
        <LibraryImportDraft
          text={text}
          issues={issues}
          preview={preview}
          decisions={decisions}
          excludeInvalid={excludeInvalid}
          onChooseFile={chooseImportFile}
          onChangeText={changeText}
          onDecisionsChange={setDecisions}
          onExcludeInvalidChange={setExcludeInvalid}
          onPreview={previewImport}
          onCommit={commitImport}
        />
        <LibraryRecipeList
          library={library}
          selected={selected}
          onToggleSelection={(id, checked) => {
            setSelected(checked ? [...selected, id] : selected.filter(item => item !== id))
            setPlan(undefined)
          }}
          onPreviewHistory={previewRetainedEntry}
          onReload={() =>
            void run(async current => {
              await reload()
              if (current()) {
                setSelected([])
                setPlan(undefined)
                setHistoryPreview(undefined)
              }
            })
          }
        />
        {historyPreview && (
          <div className={styles.preview}>
            <p>{t('library.historyHint')}</p>
            {historyPreview.rows[0].status === 'repair' && <p>{t('library.repairHint')}</p>}
            <LibraryRecipeComparison
              current={historyPreview.rows[0].existing}
              incoming={historyPreview.rows[0].candidate}
            />
            <button
              type="button"
              onClick={() =>
                void run(async current => {
                  const row = historyPreview.rows[0]
                  await commitRecipeImport(historyPreview, { [row.recipeId]: 'accept' }, false)
                  if (!current()) return
                  setSelected([])
                  setPlan(undefined)
                  setPreview(undefined)
                  setIssues([])
                  setHistoryPreview(undefined)
                  setStatus(t('library.historyRestored', { name: row.candidate.name }))
                  await refreshAfterCommit(current)
                })
              }
            >
              {t('library.restoreHistory')}
            </button>
            <button type="button" onClick={() => setHistoryPreview(undefined)}>
              {t('library.cancelPreview')}
            </button>
          </div>
        )}
        <p>{t('library.selected', { count: selected.length })}</p>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setSelected([])
              setPlan(undefined)
            }}
          >
            {t('library.clearSelection')}
          </button>
        )}
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={adoptTicks}
            onChange={event => {
              setAdoptTicks(event.target.checked)
              setPlan(undefined)
            }}
          />
          {t('library.adoptTicks')}
        </label>
        <button
          type="button"
          disabled={!selected.length}
          onClick={() =>
            void run(async current => {
              setPlan(undefined)
              const snapshot = await readRecipeLibrary()
              if (!current()) return
              const chosen = currentLibraryEntries(snapshot).filter(entry =>
                selected.includes(entry.id),
              )
              if (chosen.length !== selected.length) throw new Error(t('library.outdatedSelection'))
              setPlan(previewRecipeInstantiation(chosen, getPosition(), adoptTicks))
            })
          }
        >
          {t('library.previewNodes')}
        </button>
        {plan && (
          <div className={styles.preview}>
            <p>{t('library.nodePreview', { count: plan.nodes.length })}</p>
            {plan.nodes.map(node => (
              <div className={styles.card} key={node.id}>
                <strong>{node.data.machine_name}</strong>
                <span>{t('library.cycle', { seconds: node.data.duration_seconds })}</span>
                <span>
                  {t('library.inputs')}:{' '}
                  {node.data.base_inputs
                    ?.map(port => `${port.category}:${port.id} × ${port.amount}`)
                    .join(', ') || t('library.noPorts')}
                </span>
                <span>
                  {t('library.outputs')}:{' '}
                  {node.data.base_outputs
                    ?.map(port => `${port.category}:${port.id} × ${port.amount}`)
                    .join(', ') || t('library.noPorts')}
                </span>
              </div>
            ))}
            {plan.adoptedTicks.map(change => (
              <p key={change.source}>{t('library.tickChange', change)}</p>
            ))}
            {plan.addedUnits.length > 0 && (
              <p>{t('library.addedUnits', { units: plan.addedUnits.join(', ') })}</p>
            )}
            {plan.globalResources.length > 0 && (
              <p>{t('library.globalBus', { resources: plan.globalResources.join(', ') })}</p>
            )}
            <button
              type="button"
              onClick={() =>
                void run(async current => {
                  await onInstantiate(plan)
                  if (!current()) return
                  setStatus(t('library.inserted', { count: plan.nodes.length }))
                  setPlan(undefined)
                })
              }
            >
              {t('library.addNodes')}
            </button>
            <button type="button" onClick={() => setPlan(undefined)}>
              {t('library.cancelPreview')}
            </button>
          </div>
        )}
      </fieldset>
      {busy && <p role="status">{t('library.working')}</p>}
    </section>
  )
}
