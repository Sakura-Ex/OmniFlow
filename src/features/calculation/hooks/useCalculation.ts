import { runNetworkDiagnostics, explainActiveLimits } from '../diagnostics'
import type { LPRequest } from '@/common/types/lp'
import { useCallback, useEffect, useRef } from 'react'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { captureNetworkInput, type NetworkInputCapture } from '@/features/canvas/networkInput'
import { generateId } from '@/common/utils/id'
import { requestCalculation } from '../calculationTransport'
import { compileNetwork } from '../networkCompiler'
import { mapCalculationResult } from '../results/calculationResult'
import {
  calculationDocumentKey,
  CalculationSession,
  sameCalculationInputs,
  type CalculationInputs,
} from '../calculationSession'
import { hasDraggingNode } from '@/features/canvas/canvas.utils'
import { parsePortKey } from '@/common/utils/portAddress'

/**
 * Compile one snapshot, cancel obsolete work, and apply only matching verified results.
 * @returns Calculation commands and current presentation values.
 */
export function useCalculation() {
  const session = useRef(new CalculationSession())
  const systemInputs = useCanvasStore(s => s.systemInputs)
  const systemOutputs = useCanvasStore(s => s.systemOutputs)
  const lastSystemInputs = useCanvasStore(s => s.lastSystemInputs)
  const lastSystemOutputs = useCanvasStore(s => s.lastSystemOutputs)
  const globalInputIds = useCanvasStore(s => s.globalInputIds)
  const globalOutputIds = useCanvasStore(s => s.globalOutputIds)
  const capexList = useCanvasStore(s => s.capexList)
  const error = useCanvasStore(s => s.error)
  const invalidateCalculation = useCanvasStore(s => s.invalidateCalculation)
  const resetCalculationState = useCanvasStore(s => s.resetCalculationState)
  const setCalculationResult = useCanvasStore(s => s.setCalculationResult)
  const setActiveLimits = useCanvasStore(s => s.setActiveLimits)
  const setDiagnosticReport = useCanvasStore(s => s.setDiagnosticReport)
  const beginCalculation = useCanvasStore(s => s.beginCalculation)
  const captureResultEvidence = useCanvasStore(s => s.captureResultEvidence)
  const observed = useRef<{ inputs: CalculationInputs; key: string } | null>(null)
  const memoKey = useCallback((input: NetworkInputCapture['input']) => {
    const inputs = [
      input.nodes,
      input.edges,
      input.recipes,
      input.configuration,
      input.environment,
    ] satisfies CalculationInputs
    const previous = observed.current
    const key =
      previous && sameCalculationInputs(previous.inputs, inputs)
        ? previous.key
        : calculationDocumentKey(...inputs)
    observed.current = { inputs, key }
    return key
  }, [])
  useEffect(() => {
    const activeSession = session.current
    let key = memoKey(captureNetworkInput().input)
    const changed = (canvas = useCanvasStore.getState()) => {
      if (hasDraggingNode(canvas.nodes)) return
      const next = memoKey(captureNetworkInput(canvas).input)
      if (key === next) return
      key = next
      activeSession.invalidate()
      invalidateCalculation()
    }
    const dispose = [
      useCanvasStore.subscribe(changed),
      useRecipeStore.subscribe(() => changed()),
      useSettingsStore.subscribe(() => changed()),
    ]
    return () => {
      dispose.forEach(unsubscribe => unsubscribe())
      activeSession.invalidate()
    }
  }, [memoKey, invalidateCalculation])
  const resetSystemStats = useCallback(() => {
    session.current.invalidate()
    resetCalculationState()
  }, [resetCalculationState])
  const handleCalculate = useCallback(async () => {
    const started = performance.now()
    const deadline = started + 10000
    const requestId = generateId()
    const pending = session.current.begin()
    beginCalculation()
    // Running-state subscribers may synchronously update the owners before compilation.
    const { input, documentRevision } = captureNetworkInput()
    const key = memoKey(input)
    const isCurrent = () => {
      if (!pending.isCurrent()) return false
      const current = captureNetworkInput()
      return memoKey(current.input) === key && current.documentRevision === documentRevision
    }
    try {
      const model = compileNetwork({
        ...input,
        requestId,
        documentRevision,
      })
      const evidence = captureResultEvidence(model)
      const solve = async (request: LPRequest) => {
        const remaining = deadline - performance.now()
        if (remaining <= 0) throw new Error('请求总预算已用尽，尚未取得已验证方案。')
        const submitted = {
          ...request,
          solver_options: {
            time_limit_ms: Math.min(request.solver_options.time_limit_ms, remaining),
          },
        }
        return requestCalculation(submitted, { signal: pending.signal, timeoutMs: remaining })
      }
      const result = await solve(model.request)
      if (!isCurrent()) return
      setCalculationResult(mapCalculationResult(model, result), evidence)
      if (!isCurrent()) return
      setActiveLimits(explainActiveLimits(model, result))
      if (result.status === 'infeasible') {
        const report = await runNetworkDiagnostics(model, result, {
          deadline,
          requestId: generateId(),
          solve,
          isCurrent,
        })
        if (isCurrent() && report.status !== 'stale') setDiagnosticReport(report)
      }
    } catch (failure) {
      if (!isCurrent()) return
      const message = failure instanceof Error ? failure.message : String(failure)
      const addresses = message.match(/\["(?:[^"\\]|\\.)*","(?:[^"\\]|\\.)*"\]/g) ?? []
      setCalculationResult({
        status: performance.now() >= deadline ? 'limit_reached' : 'solver_error',
        message: performance.now() >= deadline ? '请求总预算已用尽，尚未取得已验证方案。' : message,
        errors: addresses.map(address => ({
          node_id: parsePortKey(address)[0],
          path: [address],
          code: 'compile_error',
          message,
        })),
      })
    }
  }, [
    beginCalculation,
    captureResultEvidence,
    memoKey,
    setCalculationResult,
    setActiveLimits,
    setDiagnosticReport,
  ])
  return {
    systemInputs,
    systemOutputs,
    lastSystemInputs,
    lastSystemOutputs,
    globalInputIds,
    globalOutputIds,
    capexList,
    error,
    resetSystemStats,
    handleCalculate,
  }
}
