import { createSplitterData } from '@/features/calculation/splitter'
import { graphPorts, connectionIssue } from '@/features/calculation/graphPorts'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useCallback } from 'react'
import type { MouseEvent } from 'react'
import { addEdge, type Connection, type Edge } from 'reactflow'
import type { GraphNode as Node, GraphNodeOf } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { DEFAULT_RESOURCE_CATEGORY } from '@/common/utils/resourceId'

/** Parameters for the `useCanvasOperations` hook. */
type UseCanvasOperationsParams = {
  setNodes: (nodes: Node[]) => void
  setEdges: (edges: Edge[]) => void
  takeSnapshot: () => void
  getViewportCenter: () => { x: number; y: number }
}

/**
 * Generate a unique node identifier.
 * @returns A unique node ID string.
 */
function makeId() {
  return `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
}

/**
 * Provides all canvas-level operations: adding nodes, connecting edges,
 * selection management and clearing the canvas.
 *
 * @param root0 - Hook parameters.
 * @param root0.setNodes - State setter for nodes.
 * @param root0.setEdges - State setter for edges.
 * @param root0.takeSnapshot - Pushes the current state onto the undo stack.
 * @param root0.getViewportCenter - Returns the current viewport centre coordinates.
 * @returns An object with connection validation (`isValidConnection`),
 *          edge/node creation handlers (`onConnect`, `onEdgeDoubleClick`,
 *          `handleAddSource`, `handleAddFurnace`, `handleAddCustomRecipe`,
 *          `handleAddTarget`), deletion handlers (`handleClear`,
 *          `handleDeleteSelected`, `handleDeleteSelectedEdges`,
 *          `handleDeleteSelectedNodes`), and selection handlers
 *          (`handleSelectAll`, `handleClearSelection`).
 */
export function useCanvasOperations({
  setNodes,
  setEdges,
  takeSnapshot,
  getViewportCenter,
}: UseCanvasOperationsParams) {
  const addNode = useCanvasStore(s => s.addNode)
  const addRecipeNode = useCanvasStore(s => s.addRecipeNode)
  const clearAll = useCanvasStore(s => s.clearAll)
  const deleteSelected = useCanvasStore(s => s.deleteSelected)
  const deleteSelectedEdges = useCanvasStore(s => s.deleteSelectedEdges)

  const isValidConnection = useCallback((connection: Connection) => {
    try {
      const state = useCanvasStore.getState()
      return !connectionIssue(
        connection,
        graphPorts(
          state.nodes.filter(n => n.id === connection.source || n.id === connection.target),
          useRecipeStore.getState().recipes,
          useSettingsStore.getState().units,
        ),
      )
    } catch {
      return false
    }
  }, [])

  const onConnect = useCallback(
    (params: Connection) => {
      if (!isValidConnection(params)) return
      takeSnapshot()
      const edge: Edge = {
        id: `e-${params.source}-${params.sourceHandle || ''}-${params.target}-${params.targetHandle || ''}-${Date.now()}`,
        source: params.source!,
        sourceHandle: params.sourceHandle,
        target: params.target!,
        targetHandle: params.targetHandle,
        type: 'default',
      }
      setEdges(addEdge(edge, useCanvasStore.getState().edges))
    },
    [isValidConnection, setEdges, takeSnapshot],
  )

  const onEdgeDoubleClick = useCallback(
    (_: MouseEvent, edge: Edge) => {
      takeSnapshot()
      setEdges(useCanvasStore.getState().edges.filter(e => e.id !== edge.id))
    },
    [setEdges, takeSnapshot],
  )

  const handleAddSplitter = useCallback(() => {
    takeSnapshot()
    addNode({
      id: makeId(),
      type: 'splitterNode',
      position: getViewportCenter(),
      data: createSplitterData(),
    })
  }, [takeSnapshot, getViewportCenter, addNode])

  const handleAddSource = useCallback(() => {
    takeSnapshot()
    const id = makeId()
    const center = getViewportCenter()
    const newNode: Node = {
      id,
      type: 'sourceNode',
      position: {
        x: center.x + (Math.random() - 0.5) * 100,
        y: center.y + (Math.random() - 0.5) * 100,
      },
      data: {
        mode: 'infinite',
        ports: [{ id: `item_${id.slice(-4)}`, amount: 100, category: DEFAULT_RESOURCE_CATEGORY }],
      },
    }
    addNode(newNode)
  }, [takeSnapshot, getViewportCenter, addNode])

  const handleAddFurnace = useCallback(() => {
    takeSnapshot()
    const id = makeId()
    const center = getViewportCenter()
    const nodeData: RecipeNodeData = {
      recipe_id: `recipe_${id}`,
      machine_name: 'Generic Machine',
      system: 'gregtech',
      recipe_type_id: 'gt_electric',
      inputs: [],
      outputs: [],
      duration_seconds: 5,
      mode: 'auto',
      recipe_type_parameters: { eu_per_tick: 32 },
      metadata: {},
    }
    const newNode: GraphNodeOf<'recipeNode'> = {
      id,
      type: 'recipeNode',
      position: {
        x: center.x + (Math.random() - 0.5) * 100,
        y: center.y + (Math.random() - 0.5) * 100,
      },
      data: nodeData,
    }
    addRecipeNode(id, nodeData, newNode)
  }, [takeSnapshot, getViewportCenter, addRecipeNode])

  const handleAddCustomRecipe = useCallback(() => {
    takeSnapshot()
    const id = makeId()
    const center = getViewportCenter()
    const nodeData: RecipeNodeData = {
      recipe_id: `custom_${id}`,
      machine_name: 'Custom Machine',
      system: 'custom',
      recipe_type_id: 'custom_generic',
      recipe_type_parameters: {},
      inputs: [],
      outputs: [],
      duration_seconds: 1,
      mode: 'auto',
      metadata: {},
    }
    const newNode: GraphNodeOf<'recipeNode'> = {
      id,
      type: 'recipeNode',
      position: {
        x: center.x + (Math.random() - 0.5) * 100,
        y: center.y + (Math.random() - 0.5) * 100,
      },
      data: nodeData,
    }
    addRecipeNode(id, nodeData, newNode)
  }, [takeSnapshot, getViewportCenter, addRecipeNode])

  const handleAddTarget = useCallback(() => {
    takeSnapshot()
    const id = makeId()
    const center = getViewportCenter()
    const newNode: Node = {
      id,
      type: 'targetNode',
      position: {
        x: center.x + (Math.random() - 0.5) * 100,
        y: center.y + (Math.random() - 0.5) * 100,
      },
      data: {
        mode: 'maximize',
        ports: [{ id: `demand_${id.slice(-4)}`, amount: 100, category: DEFAULT_RESOURCE_CATEGORY }],
      },
    }
    addNode(newNode)
  }, [takeSnapshot, getViewportCenter, addNode])

  const handleClear = useCallback(() => {
    takeSnapshot()
    clearAll()
  }, [takeSnapshot, clearAll])

  const handleDeleteSelected = useCallback(() => {
    takeSnapshot()
    deleteSelected()
  }, [takeSnapshot, deleteSelected])

  const handleDeleteSelectedEdges = useCallback(() => {
    takeSnapshot()
    deleteSelectedEdges()
  }, [takeSnapshot, deleteSelectedEdges])

  const handleDeleteSelectedNodes = useCallback(() => {
    takeSnapshot()
    deleteSelected('nodes')
  }, [takeSnapshot, deleteSelected])

  const handleSelectAll = useCallback(() => {
    const state = useCanvasStore.getState()
    setNodes(state.nodes.map(node => ({ ...node, selected: true })))
    setEdges(state.edges.map(edge => ({ ...edge, selected: true })))
  }, [setEdges, setNodes])

  const handleClearSelection = useCallback(() => {
    const state = useCanvasStore.getState()
    setNodes(state.nodes.map(node => ({ ...node, selected: false })))
    setEdges(state.edges.map(edge => ({ ...edge, selected: false })))
  }, [setEdges, setNodes])

  return {
    isValidConnection,
    onConnect,
    onEdgeDoubleClick,
    handleAddSource,
    handleAddSplitter,
    handleAddFurnace,
    handleAddCustomRecipe,
    handleAddTarget,
    handleClear,
    handleDeleteSelected,
    handleDeleteSelectedEdges,
    handleDeleteSelectedNodes,
    handleSelectAll,
    handleClearSelection,
  }
}
