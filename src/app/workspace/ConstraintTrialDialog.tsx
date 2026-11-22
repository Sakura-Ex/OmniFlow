import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import {
  constraintTrialChoices,
  constraintTrialQuantities,
  constraintTrialInstallation,
  capacityAnalysisTargets,
  costAnalysisTargets,
} from '@/features/calculation/constraintTrialChoices'
import {
  prepareCapacityAnalysis,
  prepareCostAnalysis,
  runConstraintTrials,
  type ConstraintTrialRun,
} from '@/features/calculation/constraintTrial'
import { generateId } from '@/common/utils/id'
import { requestCalculation } from '@/features/calculation/calculationTransport'
import { createQuantityFormatter } from '@/common/utils/format'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { applyConstraintTrial, captureTrialInput, isTrialInputCurrent } from './trialDocument'
import styles from './ConstraintTrialDialog.module.css'

/**
 * Subscribe to document input changes relevant to a constraint trial.
 * @param listener - Listener to notify when inputs change.
 * @returns Unsubscribe callback for all observed stores.
 */
const subscribeInputs = (listener: () => void) => {
  const dispose = [
    useCanvasStore.subscribe(listener),
    useRecipeStore.subscribe(listener),
    useSettingsStore.subscribe(listener),
  ]
  return () => dispose.forEach(stop => stop())
}

/** Run and review one isolated expansion without replacing current calculation results.
 * @param props - Initial evidence identity, draft guard and close action.
 * @param props.limitId - Optional constraint selected from the evidence list.
 * @param props.request - Resolve editor drafts before explicit application.
 * @param props.onClose - Close and restore focus.
 * @returns Focus-contained trial editor with independently validated results.
 */
export function ConstraintTrialDialog({
  limitId,
  request,
  onClose,
}: {
  limitId?: string
  request: RequestDocumentEdit
  /** Close the constraint trial dialog. */
  onClose: () => void
}) {
  const { t, locale } = useTranslation()
  const commit = useDocumentEdit()
  const [input] = useState(captureTrialInput)
  const [analysisTarget, setAnalysisTarget] = useState('')
  const original = useMemo(() => {
    try {
      return { ...constraintTrialChoices(input), error: '' }
    } catch (error) {
      return { model: null, choices: [], error: String(error) }
    }
  }, [input])
  const costs = useMemo(
    () => (original.model ? costAnalysisTargets(original.model) : []),
    [original.model],
  )
  const cost = costs.find(item => item.id === analysisTarget)
  const prepared = useMemo(() => {
    try {
      const analyzed = cost
        ? prepareCostAnalysis(input, cost.id)
        : analysisTarget
          ? prepareCapacityAnalysis(input, analysisTarget)
          : input
      const parsed = constraintTrialChoices(analyzed)
      return {
        ...parsed,
        input: analyzed,
        choices: parsed.choices.filter(item =>
          original.choices.some(previous => previous.id === item.id),
        ),
        error: '',
      }
    } catch (error) {
      return { model: null, input, choices: [], error: String(error) }
    }
  }, [input, analysisTarget, original, cost])
  const targets = useMemo(
    () => (original.model ? capacityAnalysisTargets(original.model) : []),
    [original.model],
  )
  const quantities = useMemo(
    () => (prepared.model ? constraintTrialQuantities(prepared.model) : []),
    [prepared.model],
  )
  const current = useSyncExternalStore(
    subscribeInputs,
    () => isTrialInputCurrent(input),
    () => false,
  )
  const [choiceId, setChoiceId] = useState(limitId ?? '')
  const [objectiveId, setObjectiveId] = useState('')
  const [upper, setUpper] = useState('')
  const [searchCombinations, setSearchCombinations] = useState(false)
  const [selectedTrial, setSelectedTrial] = useState(0)
  const [queued, setQueued] = useState<Array<{ id: string; upper: number }>>([])
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<ConstraintTrialRun | null>(null)
  const [error, setError] = useState('')
  const lifecycle = useRef({
    active: false,
    generation: 0,
    controller: null as AbortController | null,
  })
  const restoreFocus = useRef(true)
  const application = useRef(new AbortController())
  const choice = prepared.choices.find(item => item.id === choiceId)
  const unit =
    choice?.unit === 'operating_equivalent' ? t('problem.equivalentMachines') : choice?.unit
  /**
   * Resolve the display name of a node in the trial results.
   * @param id - Canvas node identifier.
   * @returns Recipe machine name, node label, or node identifier in fallback order.
   */
  const name = (id: string) =>
    input.recipes[id]?.machine_name || input.nodes.find(node => node.id === id)?.data.label || id
  /**
   * Determine the objective sign used when displaying a node's result.
   * @param id - Node identifier in the trial objectives.
   * @returns Minus one for objectives whose coefficients are all non-positive, otherwise one.
   */
  const objectiveSign = (id: string) =>
    prepared.model?.request.objectives
      .find(item => item.id === id)
      ?.coefficients.every(term => term.value <= 0)
      ? -1
      : 1
  /**
   * Resolve the trial target’s display label.
   * @param id - Trial target identifier.
   * @returns Label for the objective or boundary target, with the identifier as fallback.
   */
  const targetName = (id: string) => {
    const objective = prepared.model?.request.objectives.find(item => item.id === id)
    const terms =
      objective?.coefficients.map(term => {
        const origin = prepared.model!.provenance.variables[term.col]
        const port = prepared.model!.ports.find(port => origin.portKeys.includes(port.key))
        return `${t(term.value < 0 ? 'trial.maximize' : 'trial.minimize')} ${origin.kind === 'operation' ? t('trial.machineUse') : `${t(origin.kind === 'source' || origin.kind === 'spill' ? `trial.costKind.${origin.kind}` : `trial.quantityKind.${origin.kind}`)} ${port?.resourceId ?? ''}`}`
      }) ?? []
    return `${[...new Set(terms)].join(' + ')} · ${t('trial.priority', { value: objective?.priority ?? 0 })}`
  }
  useEffect(() => {
    const active = lifecycle.current
    active.active = true
    application.current = new AbortController()
    return () => {
      active.active = false
      application.current.abort()
      active.generation++
      active.controller?.abort()
    }
  }, [lifecycle])
  // Invalidate both owner requests before releasing the modal and restoring focus.
  const { ref: dialog, onCancel } = useModalDialog({
    onRequestClose: onClose,
    /**
     * Restore focus after closing the trial dialog.
     * @param previous - Element focused before the dialog opened.
     * @returns Previous focus target if focus restoration is enabled, otherwise null.
     */
    restoreFocus: previous => (restoreFocus.current ? previous : null),
  })
  /** Cancel the current trial and discard its pending result. */
  const cancel = () => {
    lifecycle.current.generation++
    lifecycle.current.controller?.abort()
    setRunning(false)
    setResult(null)
    setError(t('trial.cancelled'))
  }
  const pendingValid = Boolean(
    choice && upper.trim() && Number.isFinite(Number(upper)) && Number(upper) > choice.change.upper,
  )
  const changes = queued.flatMap(item => {
    const selected = prepared.choices.find(option => option.id === item.id)
    return selected ? [{ ...selected.change, upper: item.upper }] : []
  })
  const completeQueue = changes.length === queued.length
  if (pendingValid && choice) changes.push({ ...choice.change, upper: Number(upper) })
  const valid = Boolean(
    objectiveId &&
    changes.length > 0 &&
    changes.length <= (searchCombinations ? 5 : 32) &&
    completeQueue &&
    (!choiceId || pendingValid),
  )
  /**
   * Submit a trial against the captured document inputs.
   * @returns Promise that settles after the trial completes or is cancelled.
   */
  const run = async () => {
    if (!valid || !current) return
    const token = ++lifecycle.current.generation
    const abort = new AbortController()
    lifecycle.current.controller = abort
    setRunning(true)
    setError('')
    setResult(null)
    setSelectedTrial(0)
    try {
      const outcome = await runConstraintTrials({
        input: prepared.input,
        objectiveId,
        changes,
        mode: searchCombinations ? 'combinations' : 'joint',
        requestPrefix: generateId(),
        budgetMs: 10000,
        /**
         * Check whether the trial still owns the pending calculation.
         * @returns Whether the request generation and captured document inputs still match.
         */
        isCurrent: () => token === lifecycle.current.generation && isTrialInputCurrent(input),
        /**
         * Calculate the submitted trial using its captured conditions.
         * @param submitted - Trial calculation input.
         * @returns Promise for the solver response under the trial's abort signal.
         */
        solve: submitted => requestCalculation(submitted, { signal: abort.signal }),
      })
      if (token === lifecycle.current.generation) setResult(outcome)
    } catch (failure) {
      if (token === lifecycle.current.generation) setError(String(failure))
    } finally {
      if (token === lifecycle.current.generation) setRunning(false)
    }
  }
  const candidate = result?.trials[selectedTrial]
  const installations = useMemo(() => {
    if (!prepared.model || !result?.baseline || !candidate) return []
    const baseline = constraintTrialInstallation(prepared.model, result.baseline)
    const after = constraintTrialInstallation(candidate.trial.model, candidate.response)
    return baseline.map(item => ({
      ...item,
      candidate: after.find(next => next.nodeId === item.nodeId)?.quantities ?? null,
    }))
  }, [prepared.model, result, candidate])
  /** Commit the proposed change when the trial result is current. */
  const apply = () => {
    const generation = lifecycle.current.generation
    request(
      () => {
        if (!lifecycle.current.active || lifecycle.current.generation !== generation) return
        if (!candidate || !candidate.response.solution) return
        try {
          if (
            applyConstraintTrial(
              input,
              candidate.trial.changes.map(item => item.change),
              commit,
            ) === 'stale'
          )
            setError(t('trial.stale'))
          else onClose()
        } catch (failure) {
          setError(String(failure))
        }
      },
      reason => {
        if (!lifecycle.current.active) return
        if (reason !== 'cancelled' && reason !== 'save-failed' && reason !== 'discard-failed')
          return
        restoreFocus.current = false
        dialog.current?.close()
        onClose()
      },
      application.current.signal,
    )
  }
  const formatter = createQuantityFormatter(locale)
  /**
   * Format a numeric value for the trial dialog’s locale.
   * @param value - Trial value to render.
   * @returns Localized number or a dash for a missing value.
   */
  const number = (value: number | null | undefined) => (value == null ? '—' : formatter(value))
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="trial-title"
      onCancel={onCancel}
    >
      <h2 id="trial-title">{t('trial.title')}</h2>
      <p>{t(cost ? 'trial.costScope' : analysisTarget ? 'trial.capacityScope' : 'trial.scope')}</p>
      <label>
        {t('trial.analysisMode')}
        <select
          disabled={running}
          value={analysisTarget}
          onChange={event => {
            setAnalysisTarget(event.target.value)
            setObjectiveId(event.target.value ? 'priority:0' : '')
            setResult(null)
          }}
        >
          <option value="">{t('trial.keepObjectives')}</option>
          {costs.map(target => (
            <option key={target.id} value={target.id}>
              {t('trial.lowerCost')} · {target.resources.join('、')} ·{' '}
              {t('trial.priority', { value: target.priority })}
            </option>
          ))}
          {targets.map(target => (
            <option key={target.key} value={target.key}>
              {t('trial.exploreCapacity')} · {name(target.nodeId)} · {target.resourceId}
            </option>
          ))}
        </select>
      </label>
      {!current && <p role="alert">{t('trial.stale')}</p>}
      {prepared.error && <p role="alert">{prepared.error}</p>}
      <label>
        {t('trial.constraint')}
        <select
          disabled={running}
          value={choiceId}
          onChange={event => {
            setChoiceId(event.target.value)
            setUpper('')
            setResult(null)
          }}
        >
          <option value="">{t('trial.choose')}</option>
          {prepared.choices
            .filter(item => !queued.some(entry => entry.id === item.id))
            .map(item => (
              <option key={item.id} value={item.id}>
                {t(`problem.limit.${item.kind}`)} · {item.nodeIds.map(name).join('、')}{' '}
                {item.resourceId}
              </option>
            ))}
        </select>
      </label>
      {!prepared.choices.length && <p>{t('trial.noChoices')}</p>}
      <label>
        {t('trial.objective')}
        <select
          disabled={running}
          value={objectiveId}
          onChange={event => {
            setObjectiveId(event.target.value)
            setResult(null)
          }}
        >
          <option value="">{t('trial.choose')}</option>
          {prepared.model?.request.objectives.map(objective => (
            <option key={objective.id} value={objective.id}>
              {targetName(objective.id)}
            </option>
          ))}
        </select>
      </label>
      {choice && (
        <p>{t('trial.before', { value: number(choice.change.upper), unit: unit ?? '' })}</p>
      )}
      <label>
        {t('trial.newUpper')} {unit}
        <input
          type="number"
          step="any"
          disabled={running}
          value={upper}
          onChange={event => {
            setUpper(event.target.value)
            setResult(null)
          }}
        />
      </label>
      <button
        disabled={running || !pendingValid || queued.length >= 31}
        onClick={() => {
          setQueued([...queued, { id: choiceId, upper: Number(upper) }])
          setChoiceId('')
          setUpper('')
          setResult(null)
        }}
      >
        {t('trial.addChange')}
      </button>
      {queued.length > 0 && (
        <section aria-label={t('trial.jointChanges')}>
          <h3>{t('trial.jointChanges')}</h3>
          <p>{t('trial.jointScope')}</p>
          <ul>
            {queued.map(item => {
              const selected = prepared.choices.find(option => option.id === item.id)
              return (
                <li key={item.id}>
                  {selected?.nodeIds.map(name).join('、')} ·{' '}
                  {selected && t(`problem.limit.${selected.kind}`)} · {selected?.change.upper} →{' '}
                  {item.upper}{' '}
                  {selected?.unit === 'operating_equivalent'
                    ? t('problem.equivalentMachines')
                    : selected?.unit}
                  <button
                    disabled={running}
                    onClick={() => {
                      setQueued(queued.filter(entry => entry.id !== item.id))
                      setResult(null)
                    }}
                  >
                    {t('trial.removeChange')}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <label className={styles.toggle}>
        <input
          type="checkbox"
          disabled={running}
          checked={searchCombinations}
          onChange={event => {
            setSearchCombinations(event.target.checked)
            setResult(null)
          }}
        />
        {t('trial.searchCombinations')}
      </label>
      {searchCombinations && <p>{t('trial.searchScope')}</p>}
      <p>{t('trial.budget')}</p>
      {error && <p role="alert">{error}</p>}
      {result && <p role="status">{t(`trial.run.${result.status}`)}</p>}
      {result && searchCombinations && (
        <section aria-label={t('trial.searchResults')}>
          <h3>{t('trial.searchResults')}</h3>
          <p>
            {t('trial.searchCoverage', {
              completed: result.trials.length,
              total: result.plannedTrials,
            })}
          </p>
          <p>{targetName(result.objectiveId)}</p>
          <table>
            <thead>
              <tr>
                <th>{t('trial.plan')}</th>
                <th>{t('trial.baseline')}</th>
                <th>{t('trial.candidate')}</th>
                <th>{t('trial.conclusion')}</th>
              </tr>
            </thead>
            <tbody>
              {result.trials.map((entry, index) => {
                const comparison = entry.objectives.find(item => item.id === result.objectiveId)
                /**
                 * Format the available trial score for display.
                 * @param value - Score value, which may be unavailable.
                 * @returns Localized score with its sign adjusted to the displayed objective direction.
                 */
                const score = (value: number | null | undefined) =>
                  number(value == null ? null : value * objectiveSign(result.objectiveId))
                return (
                  <tr key={entry.trial.model.request.request_id}>
                    <th>
                      <button
                        aria-pressed={selectedTrial === index}
                        onClick={() => setSelectedTrial(index)}
                      >
                        {t('trial.planNumber', {
                          number: index + 1,
                          count: entry.trial.changes.length,
                        })}
                      </button>
                    </th>
                    <td>{score(comparison?.baseline)}</td>
                    <td>{score(comparison?.candidate)}</td>
                    <td>{t(`trial.conclusion.${comparison?.conclusion ?? 'unproven'}`)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}
      {candidate && (
        <section aria-label={t('trial.comparison')}>
          {searchCombinations && (
            <h3>
              {t('trial.planNumber', {
                number: selectedTrial + 1,
                count: candidate.trial.changes.length,
              })}
            </h3>
          )}
          <p>
            {t('trial.status', {
              before: t(`trial.status.${result.baseline!.status}`),
              after: t(`trial.status.${candidate.response.status}`),
            })}
          </p>
          <ul>
            {candidate.trial.changes.map((item, index) => {
              const change = item.change
              const nodeId =
                'nodeId' in change
                  ? change.nodeId
                  : prepared.model?.ports.find(port => port.key === change.portKey)?.nodeId
              return (
                <li key={index}>
                  {nodeId ? name(nodeId) : ''}
                  {item.resourceId ? ` · ${item.resourceId}` : ''} ·{' '}
                  {t('trial.change', {
                    before: number(item.before),
                    after: number(item.after),
                    unit:
                      item.unit === 'operating_equivalent'
                        ? t('problem.equivalentMachines')
                        : item.unit,
                  })}
                </li>
              )
            })}
          </ul>
          <p>{t('trial.scores')}</p>
          <table>
            <thead>
              <tr>
                <th>{t('trial.objective')}</th>
                <th>{t('trial.baseline')}</th>
                <th>{t('trial.candidate')}</th>
                <th>{t('trial.conclusion')}</th>
              </tr>
            </thead>
            <tbody>
              {candidate.objectives.map(item => (
                <tr key={item.id}>
                  <th>{targetName(item.id)}</th>
                  <td>
                    {number(item.baseline === null ? null : item.baseline * objectiveSign(item.id))}
                  </td>
                  <td>
                    {number(
                      item.candidate === null ? null : item.candidate * objectiveSign(item.id),
                    )}
                  </td>
                  <td>{t(`trial.conclusion.${item.conclusion}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {installations.length > 0 && (
            <>
              <h3>{t('trial.installation')}</h3>
              <p>{t('trial.installationNote')}</p>
              <table>
                <thead>
                  <tr>
                    <th>{t('trial.quantity')}</th>
                    <th>{t('trial.baseline')}</th>
                    <th>{t('trial.candidate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {installations.flatMap(item =>
                    (
                      [
                        'planned_installed',
                        'existing_installed',
                        'additional_installed',
                        'utilization',
                      ] as const
                    ).map(metric => {
                      /**
                       * Format an optional comparison value for display.
                       * @param value - Numeric value, when available.
                       * @returns Formatted metric, with a dash for a missing value.
                       */
                      const display = (value: number | null | undefined) =>
                        value == null
                          ? '—'
                          : metric === 'utilization'
                            ? `${number(value * 100)}%`
                            : number(value)
                      return (
                        <tr key={`${item.nodeId}:${metric}`}>
                          <th>
                            {name(item.nodeId)} · {t(`trial.installation.${metric}`)}
                          </th>
                          <td>{display(item.quantities?.[metric])}</td>
                          <td>{display(item.candidate?.[metric])}</td>
                        </tr>
                      )
                    }),
                  )}
                </tbody>
              </table>
            </>
          )}
          <h3>{t('trial.quantities')}</h3>
          <table>
            <thead>
              <tr>
                <th>{t('trial.quantity')}</th>
                <th>{t('trial.baseline')}</th>
                <th>{t('trial.candidate')}</th>
              </tr>
            </thead>
            <tbody>
              {quantities.map((origin, index) => {
                const label =
                  origin.unit === 'operating_equivalent'
                    ? t('problem.equivalentMachines')
                    : (origin.unit ?? t('problem.unknownUnit'))
                return (
                  <tr key={index}>
                    <th>
                      {origin.nodeId ? name(origin.nodeId) : ''} ·{' '}
                      {t(`trial.quantityKind.${origin.kind}`)} {origin.resourceId} ({label})
                    </th>
                    <td>{number(result.baseline?.solution?.values[index])}</td>
                    <td>{number(candidate.response.solution?.values[index])}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p>{t('trial.jointCaveat')}</p>
        </section>
      )}
      <footer>
        <button onClick={onClose}>{t('common.close')}</button>
        {running ? (
          <button onClick={cancel}>{t('trial.cancel')}</button>
        ) : (
          <button disabled={!valid || !current} onClick={() => void run()}>
            {t('trial.run')}
          </button>
        )}
        {candidate && (
          <button disabled={!current || !candidate.response.solution || running} onClick={apply}>
            {t(candidate?.trial.changes.length === 1 ? 'trial.apply' : 'trial.applyJoint')}
          </button>
        )}
      </footer>
    </dialog>
  )
}
