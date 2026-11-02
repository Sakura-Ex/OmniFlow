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
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { createResultSlice } from './store/result.slice'
import type { CanvasStore } from './canvas.store.types'

export type { CanvasStore } from './canvas.store.types'

/** Zustand store managing all canvas state, including nodes, edges, viewport, calculation results, and derived data. */
export const useCanvasStore = create<CanvasStore>((set, get, store) => ({
  ...createResultSlice(set, get, store),
  groups: [],
  setGroups: groups =>
    set(state => ({
      groups: validateNodeGroups(
        groups,
        state.nodes.map(node => node.id),
      ),
      isDirty: true,
    })),
  networkConfiguration: emptyNetworkConfiguration(),
  setNetworkConfiguration: configuration =>
    set({ networkConfiguration: NetworkConfigurationSchema.parse(configuration), isDirty: true }),
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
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
}))
