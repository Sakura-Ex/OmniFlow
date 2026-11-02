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
  setDiagnosticReport: diagnosticReport => set({ diagnosticReport }),
  setActiveLimits: activeLimits => set({ activeLimits }),
  documentRevision: 0,
  calculationStatus: 'idle',
  calculationMessage: null,
  calculationIssues: [],
  netSummaries: [],
  systemSpills: {},
  lastCalculationResult: null,
  resultEvidence: null,
  captureResultEvidence: model =>
    compiledResultEvidence(model, useGlobalResourceTable.getState().entries),
  beginCalculation: () =>
    set({
      calculationStatus: 'running',
      error: null,
      calculationMessage: null,
      calculationIssues: [],
      activeLimits: [],
      diagnosticReport: undefined,
    }),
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
  setSystemInputs: v => set({ systemInputs: v }),
  setSystemOutputs: v => set({ systemOutputs: v }),
  setLastSystemInputs: v => set({ lastSystemInputs: v }),
  setLastSystemOutputs: v => set({ lastSystemOutputs: v }),
  setGlobalInputIds: v => set({ globalInputIds: v }),
  setGlobalOutputIds: v => set({ globalOutputIds: v }),
  setCapexList: v => set({ capexList: v }),
  setError: v => set({ error: v }),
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
