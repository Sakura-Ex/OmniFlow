import { useEffect, useMemo, useRef, useState } from 'react'
import { Combobox } from '@/common/components/Combobox'
import { useTranslation } from '@/common/i18n'
import { parseRecipePackage, RECIPE_PACKAGE_LIMITS, type RecipeImportIssue } from './recipePackage'
import {
  commitRecipeImport,
  currentLibraryEntries,
  libraryEntryHistory,
  orphanedLibraryEntries,
  previewLibraryHistoryRestore as previewHistory,
  previewRecipeImport,
  readRecipeLibrary,
  type RecipeImportDecision,
  type RecipeImportPreview,
  type InspectedRecipeLibrarySnapshot,
} from './library'
import { previewRecipeInstantiation, type RecipeInstantiationPlan } from './instantiation'
import styles from './RecipeLibraryPanel.module.css'
import { LibraryBackupControls } from './LibraryBackupControls'
import { LibraryRecipeComparison } from './LibraryRecipeComparison'
import { buildRecipeProducerCatalog, filterRecipeProducers } from './recipeProducers'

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
  const { t, locale } = useTranslation()
  const [library, setLibrary] = useState<InspectedRecipeLibrarySnapshot>({
    entries: [],
    heads: [],
    issues: [],
    storage: { entryIds: [], sourceKeys: [] },
  })
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<RecipeImportPreview>()
  const [historyPreview, setHistoryPreview] = useState<ReturnType<typeof previewHistory>>()
  const [issues, setIssues] = useState<RecipeImportIssue[]>([])
  const [decisions, setDecisions] = useState<Record<string, RecipeImportDecision>>({})
  const [excludeInvalid, setExcludeInvalid] = useState(false)
  const [search, setSearch] = useState('')
  const [outputResource, setOutputResource] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [adoptTicks, setAdoptTicks] = useState(false)
  const [plan, setPlan] = useState<RecipeInstantiationPlan>()
  const [busy, setBusy] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const lifetime = useRef({ active: false, operation: 0, read: 0, busy: false, backupBusy: false })

  useEffect(() => {
    const state = lifetime.current,
      read = ++state.read
    state.active = true
    void readRecipeLibrary().then(
      value => {
        if (state.active && read === state.read) setLibrary(value)
      },
      (cause: unknown) => {
        if (state.active && read === state.read) setError(String(cause))
      },
    )
    return () => {
      state.active = false
      ++state.operation
      ++state.read
    }
  }, [])

  /**
   * Run a library action while serializing writes and suppressing stale updates.
   * @param action - Action that receives a predicate for checking whether its result is still current.
   * @returns A promise that settles after the action and panel cleanup.
   */
  const run = async (action: (current: () => boolean) => Promise<void>) => {
    const state = lifetime.current
    if (!state.active || state.busy || state.backupBusy) return
    state.busy = true
    const operation = ++state.operation
    ++state.read
    /**
     * Check whether this action still owns updates to the mounted panel.
     * @returns Whether the panel is active and the operation ID still matches.
     */
    const current = () => state.active && operation === state.operation
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await action(current)
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (current()) {
        state.busy = false
        setBusy(false)
      }
    }
  }
  /**
   * Read the catalog and display it only if this is still the latest read.
   * @returns The catalog snapshot read by this call.
   */
  const reload = async () => {
    const state = lifetime.current,
      read = ++state.read
    const snapshot = await readRecipeLibrary()
    if (state.active && read === state.read) setLibrary(snapshot)
    return snapshot
  }
  /**
   * Reload the visible catalog and report refresh failures for the active operation.
   * @param current - Predicate that tests whether the committed operation still owns updates.
   * @returns A promise that settles after the reload attempt.
   */
  const refreshAfterCommit = async (current: () => boolean) => {
    try {
      await reload()
    } catch (cause) {
      if (current())
        setError(
          t('library.refreshFailed', {
            error: cause instanceof Error ? cause.message : String(cause),
          }),
        )
    }
  }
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
  const entries = useMemo(() => currentLibraryEntries(library), [library])
  const producers = useMemo(() => buildRecipeProducerCatalog(entries), [entries])
  const visible = filterRecipeProducers(entries, producers, search, outputResource)
  const packageError = issues.some(issue => !issue.recipeKey)

  return (
    <section className={styles.panel} aria-label={t('library.title')}>
      <p>{t('library.scope')}</p>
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
          onBusyChange={value => {
            lifetime.current.backupBusy = value
            if (value) ++lifetime.current.read
            setBackupBusy(value)
          }}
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
        <details>
          <summary>{t('library.import')}</summary>
          <label>
            {t('library.file')}
            <input
              type="file"
              accept=".json,application/json"
              onChange={event => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file)
                  void run(async current => {
                    if (file.size > RECIPE_PACKAGE_LIMITS.bytes)
                      throw new Error(t('library.fileTooLarge'))
                    const content = await file.text()
                    if (current()) changeText(content)
                  })
              }}
            />
          </label>
          <label>
            {t('library.json')}
            <textarea value={text} onChange={event => changeText(event.target.value)} rows={7} />
          </label>
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() =>
              void run(async current => {
                const result = parseRecipePackage(text)
                setIssues(result.issues)
                setExcludeInvalid(false)
                setPreview(undefined)
                if (!result.package) return
                const snapshot = await readRecipeLibrary()
                if (!current()) return
                const next = previewRecipeImport(result.package, result.issues, snapshot)
                setLibrary(snapshot)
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
            }
          >
            {t('library.previewImport')}
          </button>
          {issues.length > 0 && (
            <ul className={styles.issues}>
              {issues.map((issue, index) => (
                <li key={index}>
                  <code>
                    {issue.recipeKey ?? ''} {issue.path}
                  </code>
                  : {issue.message} {issue.suggestion}
                </li>
              ))}
            </ul>
          )}
          {packageError && <p>{t('library.packageErrors')}</p>}
          {preview && (
            <div>
              <p>{t('library.summary', { valid: preview.rows.length, errors: issues.length })}</p>
              {preview.rows.map(row => (
                <div className={styles.card} key={row.recipeId}>
                  <strong>{row.candidate.name}</strong>
                  <span>{t(`library.${row.status}`)}</span>
                  {row.status === 'conflict' && row.existing && (
                    <LibraryRecipeComparison current={row.existing} incoming={row.candidate} />
                  )}
                  <select
                    aria-label={row.candidate.name}
                    value={decisions[row.recipeId] ?? ''}
                    onChange={event =>
                      setDecisions({
                        ...decisions,
                        [row.recipeId]: event.target.value as RecipeImportDecision,
                      })
                    }
                  >
                    <option value="" disabled>
                      —
                    </option>
                    <option value="accept">{t('library.accept')}</option>
                    {row.existing && <option value="keep">{t('library.keep')}</option>}
                    <option value="exclude">{t('library.exclude')}</option>
                  </select>
                </div>
              ))}
              {!packageError && issues.length > 0 && (
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={excludeInvalid}
                    onChange={event => setExcludeInvalid(event.target.checked)}
                  />
                  {t('library.excludeInvalid')}
                </label>
              )}
              <button
                type="button"
                disabled={
                  packageError ||
                  (issues.length > 0 && !excludeInvalid) ||
                  preview.rows.some(row => !decisions[row.recipeId]) ||
                  !preview.rows.some(row => decisions[row.recipeId] !== 'exclude')
                }
                onClick={() =>
                  void run(async current => {
                    const ids = await commitRecipeImport(preview, decisions, excludeInvalid)
                    if (!current()) return
                    setPlan(undefined)
                    setSelected([])
                    setHistoryPreview(undefined)
                    setPreview(undefined)
                    setStatus(t('library.saved', { count: ids.length }))
                    await refreshAfterCommit(current)
                  })
                }
              >
                {t('library.save')}
              </button>
            </div>
          )}
        </details>
        <label>
          {t('library.search')}
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <label>
          {t('library.produces')}
          <Combobox
            aria-label={t('library.produces')}
            value={outputResource}
            onChange={setOutputResource}
            allowCustom
            options={[
              { value: '', label: t('library.allOutputs') },
              ...producers.resources.map(resource => ({
                value: resource.id,
                label:
                  resource.name === resource.id ? resource.id : `${resource.name} · ${resource.id}`,
              })),
            ]}
          />
        </label>
        {outputResource && <p>{t('library.producerScope')}</p>}
        {outputResource && producers.unavailable.length > 0 && (
          <details>
            <summary>
              {t('library.unavailableProducers', { count: producers.unavailable.length })}
            </summary>
            <ul>
              {producers.unavailable.map(entry => (
                <li key={entry.entryId}>
                  {entry.name}: {entry.reasons.join('; ')}
                </li>
              ))}
            </ul>
          </details>
        )}
        <button
          type="button"
          disabled={!search && !outputResource}
          onClick={() => {
            setSearch('')
            setOutputResource('')
          }}
        >
          {t('library.clearFilters')}
        </button>
        <button
          type="button"
          onClick={() =>
            void run(async current => {
              await reload()
              if (current()) {
                setSelected([])
                setPlan(undefined)
                setHistoryPreview(undefined)
              }
            })
          }
        >
          {t('library.reload')}
        </button>
        {!visible.length && <p>{t(entries.length ? 'library.noMatches' : 'library.empty')}</p>}
        {orphanedLibraryEntries(library).length > 0 && (
          <details>
            <summary>{t('library.orphanHistory')}</summary>
            <p>{t('library.repairHint')}</p>
            {orphanedLibraryEntries(library).map(entry => (
              <div className={styles.card} key={entry.id}>
                <strong>{entry.name}</strong>
                <code>{entry.id}</code>
                <LibraryRecipeComparison incoming={entry} />
                <button
                  type="button"
                  onClick={() =>
                    void run(async current => {
                      const snapshot = await readRecipeLibrary()
                      if (!current()) return
                      setHistoryPreview(previewHistory(entry.id, snapshot))
                      setLibrary(snapshot)
                    })
                  }
                >
                  {t('library.previewHistory')}
                </button>
              </div>
            ))}
          </details>
        )}
        {visible.map(entry => (
          <div className={styles.card} key={entry.id}>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={selected.includes(entry.id)}
                onChange={event => {
                  setSelected(
                    event.target.checked
                      ? [...selected, entry.id]
                      : selected.filter(id => id !== entry.id),
                  )
                  setPlan(undefined)
                }}
              />
              <strong>{entry.name}</strong>
            </label>
            <span>{t('library.source', { source: entry.sourceName ?? entry.sourceId })}</span>
            {entry.tags.length > 0 && <span>{entry.tags.join(' · ')}</span>}
            {libraryEntryHistory(entry, library).length > 0 && (
              <details>
                <summary>
                  {t('library.history', { count: libraryEntryHistory(entry, library).length })}
                </summary>
                {libraryEntryHistory(entry, library).map(previous => (
                  <div key={previous.id}>
                    <strong>{previous.name}</strong>
                    <p>
                      {t('library.importedAt', {
                        time: new Date(previous.createdAt).toLocaleString(locale),
                      })}
                    </p>
                    <p>
                      {t('library.cycle', {
                        seconds:
                          previous.recipe.base_duration_seconds ?? previous.recipe.duration_seconds,
                      })}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void run(async current => {
                          const snapshot = await readRecipeLibrary()
                          if (!current()) return
                          setHistoryPreview(previewHistory(previous.id, snapshot))
                          setLibrary(snapshot)
                        })
                      }
                    >
                      {t('library.previewHistory')}
                    </button>
                  </div>
                ))}
              </details>
            )}
          </div>
        ))}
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
