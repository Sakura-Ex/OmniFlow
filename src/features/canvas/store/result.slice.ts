import type { StateCreator } from 'zustand'
import { mapGraphNodeData } from '@/common/utils/graphNode'
import { stripCalculationResults } from '@/common/utils/calculationState'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { formatCalculationError } from '@/features/calculation/calculationClient'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { compiledResultEvidence, documentResultEvidence } from '../resultEvidence'
import type { CanvasStore } from '../canvas.store.types'
import type { ResultSlice } from './result.types'

/**
 * Remove transient calculation values while retaining editable node data.
 * @param nodes - Current canvas nodes.
 * @returns Nodes without values from a previous calculation.
 */
function clearNodeResults(nodes: Node[]): Node[] {
  return nodes.map(node => mapGraphNodeData(node, stripCalculationResults))
}

/**
 * Compose calculation state and actions into the single canvas store.
 * @param set - Update the shared canvas store with a complete action patch.
 * @returns Initial result state and calculation actions using the shared store.
 */
export const createResultSlice: StateCreator<CanvasStore, [], [], ResultSlice> = set => ({
  diagnosticReport: undefined,
  activeLimits: [],
  startup: undefined,
  /**
   * Publish the diagnostic report for the current solve.
   * @param diagnosticReport - Diagnostic report to publish, or null to clear it.
   * @returns No value.
   */
  setDiagnosticReport: diagnosticReport => set({ diagnosticReport }),
  /**
   * Replace the list of active constraints.
   * @param activeLimits - Active-limit evidence for the accepted solve.
   * @returns No value.
   */
  setActiveLimits: activeLimits => set({ activeLimits }),
  documentRevision: 0,
  calculationStatus: 'idle',
  calculationMessage: null,
  calculationIssues: [],
  netSummaries: [],
  systemSpills: {},
  lastCalculationResult: null,
  resultEvidence: null,
  /**
   * Capture compiled evidence using the resource registry at solve time.
   * @param model - Compiled model whose provenance and resource labels will be retained.
   * @returns Evidence snapshot for later presentation.
   */
  captureResultEvidence: model =>
    compiledResultEvidence(model, useGlobalResourceTable.getState().entries),
  /**
   * Mark calculation as running and reset request feedback.
   * @returns No value.
   */
  beginCalculation: () =>
    set({
      calculationStatus: 'running',
      error: null,
      calculationMessage: null,
      calculationIssues: [],
      activeLimits: [],
      diagnosticReport: undefined,
    }),
  /**
   * Advance the document revision and mark calculation evidence stale.
   * @returns No value.
   */
  invalidateCalculation: () =>
    set(state => ({
      documentRevision: state.documentRevision + 1,
      calculationStatus: 'stale',
      diagnosticReport: undefined,
      activeLimits: [],
      error: null,
      calculationMessage: null,
      calculationIssues: [],
    })),
  systemInputs: {},
  systemOutputs: {},
  lastSystemInputs: {},
  lastSystemOutputs: {},
  globalInputIds: [],
  globalOutputIds: [],
  capexList: {},
  error: null,
  /**
   * Replace the displayed system input rates.
   * @param v - Canonical input rates keyed by resource ID.
   * @returns No value.
   */
  setSystemInputs: v => set({ systemInputs: v }),
  /**
   * Replace the displayed system output rates.
   * @param v - Canonical output rates keyed by resource ID.
   * @returns No value.
   */
  setSystemOutputs: v => set({ systemOutputs: v }),
  /**
   * Record previous system input rates for comparison.
   * @param v - Previous canonical input rates keyed by resource ID.
   * @returns No value.
   */
  setLastSystemInputs: v => set({ lastSystemInputs: v }),
  /**
   * Record previous system output rates for comparison.
   * @param v - Previous canonical output rates keyed by resource ID.
   * @returns No value.
   */
  setLastSystemOutputs: v => set({ lastSystemOutputs: v }),
  /**
   * Replace the resource identities listed as global inputs.
   * @param v - Resource IDs shown as global inputs.
   * @returns No value.
   */
  setGlobalInputIds: v => set({ globalInputIds: v }),
  /**
   * Replace the resource identities listed as global outputs.
   * @param v - Resource IDs shown as global outputs.
   * @returns No value.
   */
  setGlobalOutputIds: v => set({ globalOutputIds: v }),
  /**
   * Replace the calculated capital requirements.
   * @param v - Capital requirements from the calculation result.
   * @returns No value.
   */
  setCapexList: v => set({ capexList: v }),
  /**
   * Publish or clear the calculation error.
   * @param v - Error text to present, or null to clear it.
   * @returns No value.
   */
  setError: v => set({ error: v }),
  /**
   * Reset calculation state and discard retained evidence.
   * @returns No value.
   */
  resetCalculationState: () =>
    set(state => ({
      lastCalculationResult: null,
      resultEvidence: null,
      calculationStatus: 'idle',
      diagnosticReport: undefined,
      activeLimits: [],
      startup: undefined,
      calculationMessage: null,
      calculationIssues: [],
      netSummaries: [],
      systemSpills: {},
      nodes: clearNodeResults(state.nodes),
      systemInputs: {},
      systemOutputs: {},
      lastSystemInputs: {},
      lastSystemOutputs: {},
      globalInputIds: [],
      globalOutputIds: [],
      capexList: {},
      error: null,
    })),
  /**
   * Project the solver result into node data and update system totals and status.
   * @param result - Mapped calculation outcome for the current request.
   * @param evidence - Optional provenance and resource metadata captured at compilation.
   */
  setCalculationResult: (result, evidence) => {
    const nodeResults = result.node_results ?? {}
    const nextSystemInputs = result.system_inputs ?? {}
    const nextSystemOutputs = result.system_outputs ?? {}

    if (
      result.status !== 'success' &&
      !(result.status === 'limit_reached' && result.has_verified_solution)
    ) {
      set({
        activeLimits: [],
        diagnosticReport: undefined,
        error: formatCalculationError(result),
        calculationStatus: 'error',
        calculationMessage: result.message ?? null,
        calculationIssues: result.errors ?? [],
      })
      return
    }

    set(state => {
      const nextNodes = state.nodes.map(node =>
        mapGraphNodeData(node, data => ({
          ...stripCalculationResults(data),
          ...nodeResults[node.id],
        })),
      )

      const capexMap = result.bom ?? {}

      return {
        lastCalculationResult: result,
        calculationIssues: [],
        resultEvidence:
          evidence ??
          documentResultEvidence(
            state.nodes,
            useRecipeStore.getState().recipes,
            state.networkConfiguration,
            useSettingsStore.getState().units,
            useGlobalResourceTable.getState().entries,
          ),
        nodes: nextNodes,
        startup: result.startup,
        error: null,
        calculationStatus: result.status === 'success' ? 'success' : 'feasible',
        calculationMessage: result.message ?? null,
        netSummaries: result.net_summaries ?? [],
        systemSpills: result.system_spills ?? {},
        systemInputs: nextSystemInputs,
        systemOutputs: nextSystemOutputs,
        lastSystemInputs: nextSystemInputs,
        lastSystemOutputs: nextSystemOutputs,
        capexList: capexMap,
      }
    })
  },
})
