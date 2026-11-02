import { mapGraphNodeData } from '@/common/utils/graphNode'
import { parsePortKey } from '@/common/utils/portAddress'
import { validateNodeGroups } from './nodeGroups'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { configureEndpointPorts } from '@/features/calculation/endpointConfiguration'
import {
  emptyNetworkConfiguration,
  NetworkConfigurationSchema,
} from '@/common/schemas/network.schema'
import { useSettingsStore } from '@/features/settings/settings.store'
import { normalizeGraph } from './graphDocument'
import { normalizeCanvasNode, parseCanvasNode } from './canvas.validators'
import { create } from 'zustand'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { formatCalculationError } from '@/features/calculation/calculationClient'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { compiledResultEvidence, documentResultEvidence } from './resultEvidence'
import type { CanvasStore } from './canvas.store.types'

export type { CanvasStore } from './canvas.store.types'

/**
 * Remove transient calculation values while retaining editable node data.
 * @param nodes - Current canvas nodes.
 * @returns Nodes without values from a previous calculation.
 */
function clearNodeResults(nodes: Node[]): Node[] {
  return nodes.map(node => mapGraphNodeData(node, stripCalculationResults))
}

/** Zustand store managing all canvas state, including nodes, edges, viewport, calculation results, and derived data. */
export const useCanvasStore = create<CanvasStore>((set, get) => ({
  groups: [],
  setGroups: groups =>
    set(state => ({
      groups: validateNodeGroups(
        groups,
        state.nodes.map(node => node.id),
      ),
      isDirty: true,
    })),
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
  networkConfiguration: emptyNetworkConfiguration(),
  setNetworkConfiguration: configuration =>
    set({ networkConfiguration: NetworkConfigurationSchema.parse(configuration), isDirty: true }),
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  systemInputs: {},
  systemOutputs: {},
  lastSystemInputs: {},
  lastSystemOutputs: {},
  globalInputIds: [],
  globalOutputIds: [],
  capexList: {},
  error: null,
  isDirty: false,
  canvasId: null,
  projectId: null,

  setNodes: nodes =>
    set(state => {
      const ids = new Set(nodes.map(node => node.id))
      // Selection and measurement updates retain membership and all policy owners.
      const membershipChanged =
        state.nodes.length !== nodes.length || state.nodes.some(node => !ids.has(node.id))
      const projectedNodes = nodes.map(node => {
        const result = state.lastCalculationResult?.node_results?.[node.id]
        if (
          !result ||
          Object.entries(result).every(
            ([key, value]) => (node.data as Record<string, unknown>)[key] === value,
          )
        )
          return node
        return mapGraphNodeData(node, data => ({ ...data, ...result }))
      })
      if (!membershipChanged) return { nodes: projectedNodes }
      const ports = Object.fromEntries(
        Object.entries(state.networkConfiguration.ports).filter(([key]) =>
          ids.has(parsePortKey(key)[0]),
        ),
      )
      const machines = Object.fromEntries(
        Object.entries(state.networkConfiguration.machines).filter(([id]) => ids.has(id)),
      )
      return {
        groups: state.groups.map(group => ({
          ...group,
          nodeIds: group.nodeIds.filter(id => ids.has(id)),
        })),
        nodes: projectedNodes,
        networkConfiguration: { ...state.networkConfiguration, ports, machines },
      }
    }),
  setEdges: edges => set({ edges }),
  setSystemInputs: v => set({ systemInputs: v }),
  setSystemOutputs: v => set({ systemOutputs: v }),
  setLastSystemInputs: v => set({ lastSystemInputs: v }),
  setLastSystemOutputs: v => set({ lastSystemOutputs: v }),
  setGlobalInputIds: v => set({ globalInputIds: v }),
  setGlobalOutputIds: v => set({ globalOutputIds: v }),
  setCapexList: v => set({ capexList: v }),
  setError: v => set({ error: v }),
  markDirty: () => set({ isDirty: true }),
  loadFromDB: (
    canvasId,
    projectId,
    nodes,
    edges,
    viewport,
    recipes = {},
    configuration = emptyNetworkConfiguration(),
  ) => {
    const graph = normalizeGraph(nodes, edges, recipes)
    useRecipeStore.setState({ recipes: {} })
    useRecipeStore.getState().loadAll(graph.recipes)
    get().resetCalculationState()
    set({
      groups: [],
      canvasId,
      projectId,
      nodes: graph.nodes,
      edges: graph.edges,
      viewport,
      networkConfiguration: NetworkConfigurationSchema.parse(configuration),
      isDirty: false,
    })
  },
  resetCanvas: () =>
    set({
      groups: [],
      lastCalculationResult: null,
      resultEvidence: null,
      calculationStatus: 'idle',
      diagnosticReport: undefined,
      activeLimits: [],
      startup: undefined,
      networkConfiguration: emptyNetworkConfiguration(),
      nodes: [],
      edges: [],
      canvasId: null,
      projectId: null,
      isDirty: false,
      systemInputs: {},
      systemOutputs: {},
      lastSystemInputs: {},
      lastSystemOutputs: {},
      globalInputIds: [],
      globalOutputIds: [],
      capexList: {},
      error: null,
    }),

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

  addNode: node => {
    set(state => {
      const normalized = normalizeCanvasNode(node)
      return {
        nodes: [...state.nodes, normalized],
        networkConfiguration: configureEndpointPorts(
          state.networkConfiguration,
          normalized,
          useSettingsStore.getState().units,
        ),
      }
    })
  },

  addRecipeNode: (id, nodeData, newNode) => {
    const recipe = useRecipeStore.getState().setRecipe(id, nodeData)
    set(state => ({ nodes: [...state.nodes, { ...newNode, data: recipe }] }))
  },

  deleteSelected: (scope = 'all') => {
    set(state => {
      const toRemove = state.nodes.filter(n => n.selected).map(n => n.id)
      if (toRemove.length === 0 && (scope === 'nodes' || !state.edges.some(edge => edge.selected)))
        return state
      const recipeStore = useRecipeStore.getState()
      for (const id of toRemove) {
        recipeStore.removeRecipe(id)
      }
      const removed = new Set(toRemove)
      const networkConfiguration = {
        ...state.networkConfiguration,
        machines: Object.fromEntries(
          Object.entries(state.networkConfiguration.machines).filter(([id]) => !removed.has(id)),
        ),
        ports: Object.fromEntries(
          Object.entries(state.networkConfiguration.ports).filter(
            ([key]) => !removed.has(parsePortKey(key)[0]),
          ),
        ),
      }
      return {
        groups: state.groups.map(group => ({
          ...group,
          nodeIds: group.nodeIds.filter(id => !removed.has(id)),
        })),
        networkConfiguration,
        nodes: state.nodes.filter(n => !toRemove.includes(n.id)),
        edges: state.edges.filter(
          e =>
            (scope === 'nodes' || !e.selected) &&
            !toRemove.includes(e.source) &&
            !toRemove.includes(e.target),
        ),
      }
    })
  },

  deleteSelectedEdges: () => {
    set(state => ({ edges: state.edges.filter(e => !e.selected) }))
  },

  clearAll: () => {
    get().resetCalculationState()
    useRecipeStore.setState({ recipes: {} })
    set({
      diagnosticReport: undefined,
      activeLimits: [],
      startup: undefined,
      networkConfiguration: emptyNetworkConfiguration(),
      groups: [],
      nodes: [],
      edges: [],
      systemInputs: {},
      systemOutputs: {},
      lastSystemInputs: {},
      lastSystemOutputs: {},
      globalInputIds: [],
      globalOutputIds: [],
      capexList: {},
      error: null,
    })
  },

  updateNodeData: (nodeId, nextData) => {
    set(state => {
      const currentNode = state.nodes.find(n => n.id === nodeId)
      if (!currentNode) return state

      const currentData = currentNode.data
      const authoritative =
        currentNode.type === 'recipeNode' ? useRecipeStore.getState().recipes[nodeId] : currentData
      if (!authoritative) throw new Error(`Missing recipe: ${nodeId}`)
      const merged = { ...authoritative, ...nextData }
      const edited = normalizeCanvasNode(
        parseCanvasNode({ ...currentNode, data: stripCalculationResults(merged) }),
      )
      const mergedData = edited.data

      if (currentNode.type === 'recipeNode') {
        useRecipeStore.getState().updateRecipe(nodeId, nextData)
      }

      const dataChanged = Object.entries(mergedData).some(
        ([key, value]) => Object.entries(currentData).find(([name]) => name === key)?.[1] !== value,
      )
      if (!dataChanged) return state

      const nextNodes = state.nodes.map(node =>
        node.id === nodeId
          ? mapGraphNodeData(edited, data => ({
              ...data,
              ...state.lastCalculationResult?.node_results?.[nodeId],
            }))
          : node,
      )

      const nextEdges = state.edges
      return { nodes: nextNodes, edges: nextEdges }
    })
  },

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
}))
