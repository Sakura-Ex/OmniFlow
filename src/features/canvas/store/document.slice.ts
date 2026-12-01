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
import { applyGraphNodeChanges, applyGraphPositionChanges } from '../flowNodeAdapter'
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
  /**
   * Validate group membership against current nodes and mark the document dirty.
   * @param groups - Candidate group definitions and node membership.
   * @returns No value.
   */
  setGroups: groups =>
    set(state => ({
      groups: validateNodeGroups(
        groups,
        state.nodes.map(node => node.id),
      ),
      isDirty: true,
    })),
  networkConfiguration: emptyNetworkConfiguration(),
  /**
   * Validate routing configuration before storing it as a document edit.
   * @param configuration - Candidate configuration parsed with the network schema.
   * @returns No value.
   */
  setNetworkConfiguration: configuration =>
    set({ networkConfiguration: NetworkConfigurationSchema.parse(configuration), isDirty: true }),
  /**
   * Update a live recipe machine's operating upper bound through the shared policy.
   * @param id - Recipe node instance ID.
   * @param value - Operating upper limit, or null for unrestricted operation.
   */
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
  /**
   * Reproject calculation fields and prune groups and policies when node membership changes.
   * @param nodes - Complete replacement node collection.
   * @returns No value.
   */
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
  /**
   * Update live geometry directly when membership and payloads are unchanged.
   * @param changes - Renderer change batch.
   */
  applyNodeChanges: changes => {
    const state = get()
    const nodes = applyGraphPositionChanges(changes, state.nodes)
    if (nodes === undefined) {
      state.setNodes(applyGraphNodeChanges(changes, state.nodes))
    } else if (nodes !== state.nodes) {
      set({ nodes })
    }
  },
  /**
   * Replace the complete edge collection.
   * @param edges - Complete replacement edge collection.
   * @returns No value.
   */
  setEdges: edges => set({ edges }),
  /**
   * Append an edge using React Flow's duplicate-connection rules.
   * @param edge - Candidate connection to add to the current edge list.
   * @returns No value.
   */
  addEdge: edge => set(state => ({ edges: addEdge(edge, state.edges) })),
  /**
   * Remove the edge with the supplied identity from the current graph.
   * @param id - React Flow edge ID to remove.
   * @returns No value.
   */
  removeEdge: id => set(state => ({ edges: state.edges.filter(edge => edge.id !== id) })),
  /**
   * Normalize the loaded graph, restore recipes and reset previous calculation state.
   * @param canvasId - Stored canvas identity.
   * @param projectId - Project owning the stored canvas.
   * @param nodes - Stored nodes to normalize.
   * @param edges - Stored edges connecting the restored nodes.
   * @param viewport - Saved canvas pan and zoom.
   * @param recipes - Recipe definitions keyed by node instance ID.
   * @param configuration - Optional saved network policy.
   */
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
  /**
   * Clear the active canvas identity, graph, routing policies and displayed results.
   * @returns No value.
   */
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
  /**
   * Normalize a new node and initialize its endpoint policies.
   * @param node - New canvas node to append.
   */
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
  /**
   * Store the authoritative recipe before appending its canvas node.
   * @param id - Node instance ID used as the recipe key.
   * @param nodeData - Recipe input to normalize and store.
   * @param newNode - Canvas node receiving the authoritative recipe data.
   */
  addRecipeNode: (id, nodeData, newNode) => {
    const recipe = useRecipeStore.getState().setRecipe(id, nodeData)
    set(state => ({ nodes: [...state.nodes, { ...newNode, data: recipe }] }))
  },
  /**
   * Delete selected members and prune incident edges and owned policies.
   * @param scope - Selection category to delete, defaulting to both nodes and edges.
   */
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
  /** Remove the currently selected edges. */
  deleteSelectedEdges: () => {
    set(state => ({ edges: state.edges.filter(e => !e.selected) }))
  },
  /** Clear graph contents, recipes, policies and calculation results. */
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
  /**
   * Merge an edit with authoritative data and project retained results onto the node.
   * @param nodeId - Node instance ID to update.
   * @param nextData - Replacement or patched node data supplied by the editor.
   */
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
