import { useEffect, useMemo, useRef, useState } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import { readCanvasDocument } from '@/features/file-io/canvasDocument'
import { captureDocument } from '@/features/file-io/captureDocument'
import {
  scenarioCalculationInput,
  compareScenarioConditionDetails,
  createScenarioSnapshot,
  listScenarioSnapshots,
  saveScenarioSnapshot,
  type ScenarioSnapshot,
} from '@/features/file-io/scenarioSnapshots'
import { generateId } from '@/common/utils/id'
import { requestCalculation } from '@/features/calculation/calculationTransport'
import {
  runScenarioComparison,
  type ScenarioComparisonRun,
} from '@/features/calculation/scenarioComparison'
import { ScenarioConditionDetails } from './ScenarioConditionDetails'
import { ScenarioResultDetails } from './ScenarioResultDetails'
import styles from './ConstraintTrialDialog.module.css'

/** Browse independent named inputs and inspect condition changes before numerical comparison.
 * @param props - Draft resolution and dismissal supplied by the application.
 * @param props.request - Resolve active editor drafts before capturing a new snapshot.
 * @param props.onApply - Apply the selected saved inputs as one document edit.
 * @param props.onClose - Dismiss without replacing the current document.
 * @returns A modal scenario library with guarded immutable saves.
 */
export function ScenarioDialog({
  request,
  onClose,
  onApply,
}: {
  /**
   * Request draft authorization before applying a scenario.
   * @param action - Apply action awaiting authorization.
   * @param cancel - Optional callback when the request is cancelled.
   */
  request: (action: () => void, cancel?: () => void) => void
  /** Close the scenario comparison dialog. */
  onClose: () => void
  /**
   * Replace the workspace with the selected scenario snapshot.
   * @param snapshot - Scenario snapshot selected for applying.
   */
  onApply: (snapshot: ScenarioSnapshot) => void
}) {
  const { t } = useTranslation()
  const [snapshots, setSnapshots] = useState<ScenarioSnapshot[]>([])
  const [issues, setIssues] = useState<Array<{ id: string; message: string }>>([])
  const [name, setName] = useState('')
  const [baselineId, setBaselineId] = useState('')
  const [candidateId, setCandidateId] = useState('')
  const [busy, setBusy] = useState(false)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<ScenarioComparisonRun | null>(null)
  const calculation = useRef({ generation: 0, controller: null as AbortController | null })
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lifetime = useRef({ active: false, read: 0 })
  useEffect(() => {
    const state = lifetime.current,
      run = calculation.current
    let cancelled = false
    state.active = true
    const read = ++state.read
    void listScenarioSnapshots()
      .then(result => {
        if (!cancelled && state.active && read === state.read) {
          setSnapshots(result.snapshots)
          setIssues(result.issues)
        }
      })
      .catch((failure: unknown) => {
        if (!cancelled && state.active && read === state.read) setError(String(failure))
      })
    return () => {
      cancelled = true
      state.active = false
      ++run.generation
      run.controller?.abort()
    }
  }, [])
  // Invalidate reads and abort comparison work before releasing the modal and restoring focus.
  const { ref: dialog, onCancel } = useModalDialog({
    /** Cancel the comparison and close the scenario dialog. */
    onRequestClose: () => {
      if (!busy) onClose()
    },
  })
  const baseline = snapshots.find(item => item.id === baselineId),
    candidate = snapshots.find(item => item.id === candidateId)
  const differences = useMemo(
    () => (baseline && candidate ? compareScenarioConditionDetails(baseline, candidate) : []),
    [baseline, candidate],
  )
  const objectNames = useMemo(() => {
    const names = new Map<string, string>()
    for (const snapshot of [baseline, candidate]) {
      if (!snapshot) continue
      const { document } = readCanvasDocument(snapshot.document)
      for (const [id, recipe] of Object.entries(document.domain.recipes))
        names.set(id, recipe.machine_name)
      for (const node of document.ui.nodes) {
        const recipe = document.domain.recipes[node.id]
        const name = typeof node.data.label === 'string' ? node.data.label : recipe?.machine_name
        if (name) names.set(node.id, name)
      }
      for (const group of document.ui.groups) names.set(group.id, group.name)
    }
    return names
  }, [baseline, candidate])
  /** Abort the active scenario comparison. */
  const cancelCalculation = () => {
    ++calculation.current.generation
    calculation.current.controller?.abort()
    setRunning(false)
    setResult(null)
  }
  /**
   * Compare the selected scenario against the captured current document.
   * @returns Promise that settles after publishing the comparison result or error.
   */
  const runComparison = async () => {
    if (!baseline || !candidate) return
    const generation = ++calculation.current.generation
    const controller = new AbortController()
    calculation.current.controller = controller
    setRunning(true)
    setResult(null)
    setError('')
    try {
      const outcome = await runScenarioComparison({
        baseline: scenarioCalculationInput(baseline, 'baseline'),
        candidate: scenarioCalculationInput(candidate, 'candidate'),
        requestPrefix: generateId(),
        budgetMs: 10000,
        /**
         * Check whether this comparison still owns the active request.
         * @returns Whether the dialog is active and the comparison generation still matches.
         */
        isCurrent: () => generation === calculation.current.generation && lifetime.current.active,
        /**
         * Calculate the submitted scenario under the current comparison request.
         * @param submitted - Scenario input to calculate.
         * @returns Promise for the solver response under the comparison's abort signal.
         */
        solve: submitted => requestCalculation(submitted, { signal: controller.signal }),
      })
      if (generation === calculation.current.generation && lifetime.current.active)
        setResult(outcome)
    } catch (failure) {
      if (generation === calculation.current.generation && lifetime.current.active)
        setError(String(failure))
    } finally {
      if (generation === calculation.current.generation && lifetime.current.active)
        setRunning(false)
    }
  }
  /** Apply the chosen scenario after draft authorization. */
  const apply = () => {
    if (!candidate || busy || running) return
    const selected = candidate
    request(() => {
      try {
        onApply(selected)
        onClose()
      } catch (failure) {
        setError(String(failure))
      }
    }, onClose)
  }
  /** Save the current scenario using the entered name. */
  const persist = async () => {
    cancelCalculation()
    ++lifetime.current.read
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const snapshot = createScenarioSnapshot(name, captureDocument())
      await saveScenarioSnapshot(snapshot)
      if (!lifetime.current.active) return
      // A successful write remains successful even if refreshing the library fails.
      setSnapshots(current => [...current.filter(item => item.id !== snapshot.id), snapshot])
      setName('')
      setCandidateId(snapshot.id)
      setNotice(t('scenario.saved', { name: snapshot.name }))
      const result = await listScenarioSnapshots()
      if (!lifetime.current.active) return
      setSnapshots(result.snapshots)
      setIssues(result.issues)
    } catch (failure) {
      if (lifetime.current.active) setError(String(failure))
    } finally {
      if (lifetime.current.active) setBusy(false)
    }
  }
  /**
   * Build a display label for a scenario snapshot.
   * @param snapshot - Snapshot to summarize.
   * @returns Snapshot name followed by its creation date and time.
   */
  const label = (snapshot: ScenarioSnapshot) =>
    `${snapshot.name} · ${new Date(snapshot.createdAt).toLocaleString()}`
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="scenario-title"
      onCancel={onCancel}
    >
      <h2 id="scenario-title">{t('scenario.title')}</h2>
      <p>{t('scenario.scope')}</p>
      <label>
        {t('scenario.name')}
        <input
          value={name}
          maxLength={200}
          disabled={busy}
          onChange={event => setName(event.target.value)}
        />
      </label>
      <button
        disabled={busy || running || !name.trim()}
        onClick={() =>
          request(() => {
            void persist()
          }, onClose)
        }
      >
        {t('scenario.saveCurrent')}
      </button>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {issues.length > 0 && <p role="alert">{t('scenario.damaged', { count: issues.length })}</p>}
      {!snapshots.length && <p>{t('scenario.empty')}</p>}
      <label>
        {t('trial.baseline')}
        <select
          disabled={busy}
          value={baselineId}
          onChange={event => {
            cancelCalculation()
            setBaselineId(event.target.value)
          }}
        >
          <option value="">{t('trial.choose')}</option>
          {snapshots.map(item => (
            <option key={item.id} value={item.id}>
              {label(item)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('trial.candidate')}
        <select
          disabled={busy}
          value={candidateId}
          onChange={event => {
            cancelCalculation()
            setCandidateId(event.target.value)
          }}
        >
          <option value="">{t('trial.choose')}</option>
          {snapshots.map(item => (
            <option key={item.id} value={item.id}>
              {label(item)}
            </option>
          ))}
        </select>
      </label>
      {baseline && candidate && (
        <section aria-label={t('scenario.conditions')}>
          <h3>{t('scenario.conditions')}</h3>
          <p>{t('scenario.conditionScope')}</p>
          {!differences.length ? (
            <p>{t('scenario.identical')}</p>
          ) : (
            <ScenarioConditionDetails changes={differences} objectNames={objectNames} />
          )}
        </section>
      )}
      {baseline && candidate && (
        <section aria-label={t('scenario.numerical')}>
          <h3>{t('scenario.numerical')}</h3>
          <p>{t('scenario.numericalScope')}</p>
          <p>{t('trial.budget')}</p>
          <button
            disabled={busy || running}
            onClick={() => {
              void runComparison()
            }}
          >
            {t('scenario.calculate')}
          </button>
          {running && <button onClick={cancelCalculation}>{t('trial.cancel')}</button>}
          {result && (
            <>
              <p role="status">{t(`trial.run.${result.status}`)}</p>
              <p>
                {t('trial.status', {
                  before: result.baseline
                    ? t(`trial.status.${result.baseline.response.status}`)
                    : '—',
                  after: result.candidate
                    ? t(`trial.status.${result.candidate.response.status}`)
                    : '—',
                })}
              </p>
              {result.objectives.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th>{t('scenario.objective')}</th>
                      <th>{t('trial.baseline')}</th>
                      <th>{t('trial.candidate')}</th>
                      <th>{t('trial.conclusion')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.objectives.map(item => (
                      <tr key={item.id}>
                        <th>
                          {t('scenario.priority', {
                            value:
                              result.baseline?.model.request.objectives.find(
                                objective => objective.id === item.id,
                              )?.priority ??
                              result.candidate?.model.request.objectives.find(
                                objective => objective.id === item.id,
                              )?.priority ??
                              '—',
                          })}
                        </th>
                        <td>{item.baseline ?? '—'}</td>
                        <td>{item.candidate ?? '—'}</td>
                        <td>
                          {item.conclusion === 'incomparable'
                            ? t('scenario.incomparable')
                            : t(`trial.conclusion.${item.conclusion}`)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {result.baseline && result.candidate && (
                <ScenarioResultDetails baseline={result.baseline} candidate={result.candidate} />
              )}
            </>
          )}
        </section>
      )}
      {candidate && <p>{t('scenario.applyScope', { name: candidate.name })}</p>}
      <footer>
        <button disabled={busy} onClick={onClose}>
          {t('common.close')}
        </button>
        <button disabled={!candidate || busy || running} onClick={apply}>
          {t('scenario.apply')}
        </button>
      </footer>
    </dialog>
  )
}
