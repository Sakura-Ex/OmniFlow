import type { CalculateResponse, NetSummary, StartupChecklist } from '@/common/types/api'
import type { DiagnosticReport, ActiveLimit } from '@/features/calculation/diagnostics'
import type { CompiledNetwork } from '@/features/calculation/networkCompiler'
import type { ResultEvidence } from '../resultEvidence'

/** Calculation lifecycle and retained evidence; documentRevision tracks input invalidation. */
export type ResultSlice = {
  lastCalculationResult: CalculateResponse | null
  resultEvidence: ResultEvidence | null
  captureResultEvidence: (model: CompiledNetwork) => ResultEvidence
  beginCalculation: () => void
  diagnosticReport?: DiagnosticReport
  activeLimits: ActiveLimit[]
  startup?: StartupChecklist
  setDiagnosticReport: (report: DiagnosticReport | undefined) => void
  setActiveLimits: (limits: ActiveLimit[]) => void
  documentRevision: number
  calculationStatus: 'idle' | 'running' | 'success' | 'feasible' | 'stale' | 'error'
  calculationIssues: NonNullable<CalculateResponse['errors']>
  calculationMessage: string | null
  netSummaries: NetSummary[]
  systemSpills: Record<string, number>
  invalidateCalculation: () => void
  /** Aggregated system-wide input resource amounts keyed by resource ID. */
  systemInputs: Record<string, number>
  /** Aggregated system-wide output resource amounts keyed by resource ID. */
  systemOutputs: Record<string, number>
  /** Snapshot of `systemInputs` from the most recent calculation. */
  lastSystemInputs: Record<string, number>
  /** Snapshot of `systemOutputs` from the most recent calculation. */
  lastSystemOutputs: Record<string, number>
  /** IDs of resources routed globally as inputs. */
  globalInputIds: string[]
  /** IDs of resources routed globally as outputs. */
  globalOutputIds: string[]
  /** Computed CAPEX (capital expenditure) map keyed by recipe node ID. */
  capexList: Record<string, number>
  /** Latest calculation error message, or `null` if none. */
  error: string | null
  /** Set the system-wide input resource amounts. */
  setSystemInputs: (v: Record<string, number>) => void
  /** Set the system-wide output resource amounts. */
  setSystemOutputs: (v: Record<string, number>) => void
  /** Set the snapshot of system inputs from the last calculation. */
  setLastSystemInputs: (v: Record<string, number>) => void
  /** Set the snapshot of system outputs from the last calculation. */
  setLastSystemOutputs: (v: Record<string, number>) => void
  /** Set the list of globally routed input resource IDs. */
  setGlobalInputIds: (v: string[]) => void
  /** Set the list of globally routed output resource IDs. */
  setGlobalOutputIds: (v: string[]) => void
  /** Set the computed CAPEX map. */
  setCapexList: (v: Record<string, number>) => void
  /** Set the current calculation error (or clear it with `null`). */
  setError: (v: string | null) => void
  /** Reset only the calculation-derived state (inputs, outputs, globals, capex, error). */
  resetCalculationState: () => void
  /** Apply a calculation result to the canvas, updating node data, system balances, and CAPEX. */
  setCalculationResult: (result: CalculateResponse, evidence?: ResultEvidence) => void
}
