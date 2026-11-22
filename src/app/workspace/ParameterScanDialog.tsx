import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import { generateId } from '@/common/utils/id'
import { requestCalculation } from '@/features/calculation/calculationTransport'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { constraintTrialChoices } from '@/features/calculation/constraintTrialChoices'
import {
  parameterScanValues,
  runParameterScan,
  type ParameterScanRun,
  type ScanParameter,
} from '@/features/calculation/parameterScan'
import { captureTrialInput, isTrialInputCurrent } from './trialDocument'
import { ParameterScanResults } from './ParameterScanResults'
import styles from './ConstraintTrialDialog.module.css'

/**
 * Subscribe to document input changes that can invalidate scan results.
 * @param listener - Listener fired when inputs change.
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

/** Scan one captured finite bound while preserving normal canvas state and objectives.
 * @param props - Application-owned dismissal.
 * @param props.onClose - Close the dialog and return to the workspace.
 * @returns A modal scan editor with isolated, request-bound sample results.
 */
export function ParameterScanDialog({
  onClose,
}: {
  /** Close the parameter scan dialog. */
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [input] = useState(captureTrialInput)
  const prepared = useMemo(() => {
    try {
      return { ...constraintTrialChoices(input), error: '' }
    } catch (failure) {
      return { model: null, choices: [], error: String(failure) }
    }
  }, [input])
  const [choiceId, setChoiceId] = useState('')
  const [min, setMin] = useState('0')
  const [max, setMax] = useState('')
  const [samples, setSamples] = useState('5')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<ParameterScanRun | null>(null)
  const [error, setError] = useState('')
  const lifecycle = useRef({
    active: false,
    generation: 0,
    controller: null as AbortController | null,
  })
  const current = useSyncExternalStore(
    subscribeInputs,
    () => isTrialInputCurrent(input),
    () => false,
  )
  useEffect(() => {
    const state = lifecycle.current
    state.active = true
    const stop = subscribeInputs(() => {
      if (isTrialInputCurrent(input)) return
      ++state.generation
      state.controller?.abort()
      setRunning(false)
      setResult(null)
      setError('')
    })
    return () => {
      state.active = false
      ++state.generation
      state.controller?.abort()
      stop()
    }
  }, [input])
  // Register owner invalidation first so it runs before modal release and focus restoration.
  const dialog = useModalDialog({
    /**
     * Dismiss the scan and cancel its current request.
     * @returns {void}
     */
    onRequestClose: () => dismiss(),
  })
  /** Clear stale scan results and abort the active calculation. */
  const reset = () => {
    ++lifecycle.current.generation
    lifecycle.current.controller?.abort()
    setRunning(false)
    setResult(null)
    setError('')
  }
  /** Cancel the active scan and close the dialog. */
  const dismiss = () => {
    reset()
    onClose()
  }
  const choice = prepared.choices.find(item => item.id === choiceId)
  const unit =
    choice?.unit === 'operating_equivalent' ? t('problem.equivalentMachines') : (choice?.unit ?? '')
  let valid = Boolean(choice && min.trim() && max.trim() && samples.trim())
  if (valid) {
    try {
      parameterScanValues(Number(min), Number(max), Number(samples))
    } catch {
      valid = false
    }
  }
  /**
   * Resolve the label of a node involved in the scan.
   * @param id - Canvas node identifier.
   * @returns Recipe machine name, node label, or node identifier in fallback order.
   */
  const name = (id: string) =>
    input.recipes[id]?.machine_name || input.nodes.find(node => node.id === id)?.data.label || id
  /**
   * Submit a scan using the current target and parameter range.
   * @returns Promise that settles after the scan completes or is cancelled.
   */
  const run = async () => {
    if (!valid || !choice || !current || !isTrialInputCurrent(input) || running) return
    const token = ++lifecycle.current.generation
    const controller = new AbortController()
    lifecycle.current.controller = controller
    const change = choice.change
    const parameter: ScanParameter =
      'nodeId' in change
        ? { kind: change.kind, nodeId: change.nodeId }
        : { kind: change.kind, portKey: change.portKey }
    setRunning(true)
    setResult(null)
    setError('')
    /**
     * Check whether the submitted scan still owns the calculation.
     * @returns Whether the dialog, request generation, and submitted inputs are still current.
     */
    const active = () =>
      lifecycle.current.active &&
      token === lifecycle.current.generation &&
      isTrialInputCurrent(input)
    try {
      const outcome = await runParameterScan({
        input,
        parameter,
        min: Number(min),
        max: Number(max),
        samples: Number(samples),
        requestPrefix: generateId(),
        budgetMs: 10000,
        isCurrent: active,
        /**
         * Calculate one scan sample using the submitted document input.
         * @param submitted - Document input for the sample.
         * @returns Promise for the solver response under the scan's abort signal.
         */
        solve: submitted => requestCalculation(submitted, { signal: controller.signal }),
      })
      if (active()) setResult(outcome)
    } catch (failure) {
      if (active()) setError(String(failure))
    } finally {
      if (active()) setRunning(false)
    }
  }
  return (
    <dialog {...dialog} className={styles.dialog} aria-labelledby="parameter-scan-title">
      <h2 id="parameter-scan-title">{t('scan.title')}</h2>
      <p>{t('scan.scope')}</p>
      {!current && <p role="alert">{t('scan.stale')}</p>}
      {prepared.error && <p role="alert">{prepared.error}</p>}
      <label htmlFor="scan-parameter">{t('scan.parameter')}</label>
      <select
        id="scan-parameter"
        aria-label={t('scan.parameter')}
        value={choiceId}
        disabled={!current}
        onChange={event => {
          const value = event.target.value
          reset()
          setChoiceId(value)
          setMin('0')
          const selected = prepared.choices.find(item => item.id === value)
          setMax(selected ? String(Math.max(1, selected.change.upper)) : '')
        }}
      >
        <option value="">{t('trial.choose')}</option>
        {prepared.choices.map(item => (
          <option key={item.id} value={item.id}>
            {t(`problem.limit.${item.kind}`)} · {item.nodeIds.map(name).join('、')}{' '}
            {item.resourceId ?? ''}
          </option>
        ))}
      </select>
      {!prepared.choices.length && !prepared.error && <p>{t('scan.noChoices')}</p>}
      {choice && <p>{t('trial.before', { value: choice.change.upper, unit })}</p>}
      <label>
        {t('scan.min')} {unit}
        <input
          type="number"
          min="0"
          step="any"
          value={min}
          disabled={!current}
          onChange={event => {
            reset()
            setMin(event.target.value)
          }}
        />
      </label>
      <label>
        {t('scan.max')} {unit}
        <input
          type="number"
          min="0"
          step="any"
          value={max}
          disabled={!current}
          onChange={event => {
            reset()
            setMax(event.target.value)
          }}
        />
      </label>
      <label>
        {t('scan.samples')}
        <input
          type="number"
          min="2"
          max="31"
          step="1"
          value={samples}
          disabled={!current}
          onChange={event => {
            reset()
            setSamples(event.target.value)
          }}
        />
      </label>
      <p>{t('scan.rangeHint')}</p>
      <p>{t('scan.budget')}</p>
      {error && <p role="alert">{error}</p>}
      {running && <p role="status">{t('scan.running')}</p>}
      {current && result && <ParameterScanResults result={result} />}
      <footer>
        {running && (
          <button
            onClick={() => {
              reset()
              setError(t('scan.cancelled'))
            }}
          >
            {t('trial.cancel')}
          </button>
        )}
        <button
          disabled={!valid || !current || running}
          onClick={() => {
            void run()
          }}
        >
          {t('scan.run')}
        </button>
        <button onClick={dismiss}>{t('common.close')}</button>
      </footer>
    </dialog>
  )
}
