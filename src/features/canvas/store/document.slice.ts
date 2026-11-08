import type { StateCreator } from 'zustand'
import { addEdge } from 'reactflow'
import { mapGraphNodeData } from '@/common/utils/graphNode'
import { parsePortKey } from '@/common/utils/portAddress'
import { validateNodeGroups } from '../nodeGroups'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { configureEndpointPorts } from '@/features/calculation/endpointConfiguration'
import { updateMachineOperatingUpper } from '@/features/calculation/machineLimits'
import {
  emptyNetworkConfiguration,
  NetworkConfigurationSchema,
} from '@/common/schemas/network.schema'
import { useSettingsStore } from '@/features/settings/settings.store'
import { normalizeGraph } from '../graphDocument'
import { normalizeCanvasNode, parseCanvasNode } from '../canvas.validators'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import type { CanvasStore } from '../canvas.store.types'
import type { DocumentSlice } from './document.types'

/**
 * Compose graph state and lifecycle actions into the single canvas store.
 * @param set - Update the shared canvas store with a complete action patch.
 * @param get - Read the current shared canvas state when an action runs.
 * @returns Initial document state and actions using the shared store.
 */
export const createDocumentSlice: StateCreator<CanvasStore, [], [], DocumentSlice> = (
  set,
  get,
) => ({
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
  setMachineOperatingUpper: (id, value) => {
    const canvas = get()
    const recipe = useRecipeStore.getState().recipes[id]
    if (!recipe || !canvas.nodes.some(node => node.id === id && node.type === 'recipeNode')) return
    const configuration = updateMachineOperatingUpper(
      canvas.networkConfiguration,
      id,
      recipe,
      value,
    )
    if (configuration !== canvas.networkConfiguration) get().setNetworkConfiguration(configuration)
  },
  nodes: [],
  edges: [],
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
  addEdge: edge => set(state => ({ edges: addEdge(edge, state.edges) })),
  removeEdge: id => set(state => ({ edges: state.edges.filter(edge => edge.id !== id) })),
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
})
