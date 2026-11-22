import { createSplitterData } from '@/features/calculation/splitter'
import { graphPorts, resolveConnection } from '@/features/calculation/graphPorts'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useCallback } from 'react'
import type { MouseEvent } from 'react'
import type { Connection, Edge } from 'reactflow'
import type { GraphNode as Node, GraphNodeOf } from '@/common/types/graphNode'
import type { RecipeNodeData } from '@/common/types/recipe'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { DEFAULT_RESOURCE_CATEGORY } from '@/common/utils/resourceId'

/** Parameters for the `useCanvasOperations` hook. */
type UseCanvasOperationsParams = {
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
 * @param root0.takeSnapshot - Pushes the current state onto the undo stack.
 * @param root0.getViewportCenter - Returns the current viewport centre coordinates.
 * @returns An object with connection validation (`isValidConnection`),
 *          edge/node creation handlers (`onConnect`, `onEdgeDoubleClick`,
 *          `handleAddSource`, `handleAddFurnace`, `handleAddCustomRecipe`,
 *          `handleAddTarget`), deletion handlers (`handleClear`,
 *          `handleDeleteSelected`, `handleDeleteSelectedEdges`,
 *          `handleDeleteSelectedNodes`), and selection handlers
 *          (`handleSelectAll`, `handleClearSelection`, `handleInvertSelection`).
 */
export function useCanvasOperations({
  takeSnapshot,
  getViewportCenter,
}: UseCanvasOperationsParams) {
  const addNode = useCanvasStore(s => s.addNode)
  const addEdge = useCanvasStore(s => s.addEdge)
  const removeEdge = useCanvasStore(s => s.removeEdge)
  const addRecipeNode = useCanvasStore(s => s.addRecipeNode)
  const clearAll = useCanvasStore(s => s.clearAll)
  const deleteSelected = useCanvasStore(s => s.deleteSelected)
  const deleteSelectedEdges = useCanvasStore(s => s.deleteSelectedEdges)
  const setSelection = useCanvasStore(s => s.setSelection)

  /**
   * Resolve the two current endpoints and validate their compatibility.
   * @param connection - Proposed source and target node/handle pair.
   * @returns The compatible endpoint pair when both handles resolve.
   */
  const connectedPorts = useCallback((connection: Connection) => {
    try {
      const state = useCanvasStore.getState()
      const resolved = resolveConnection(
        connection,
        graphPorts(
          state.nodes.filter(n => n.id === connection.source || n.id === connection.target),
          useRecipeStore.getState().recipes,
          useSettingsStore.getState().units,
          state.networkConfiguration,
        ),
      )
      return typeof resolved === 'string' ? undefined : resolved
    } catch {
      return undefined
    }
  }, [])
  const isValidConnection = useCallback(
    (connection: Connection) => connectedPorts(connection) !== undefined,
    [connectedPorts],
  )

  /**
   * Record history and add a connection after validating the current endpoints.
   * @param params - Connection proposed by React Flow.
   */
  const onConnect = useCallback(
    (params: Connection) => {
      const ports = connectedPorts(params)
      if (!ports) return
      const { source, target } = ports
      takeSnapshot()
      const edge: Edge = {
        id: `e-${source.nodeId}-${source.portId}-${target.nodeId}-${target.portId}-${Date.now()}`,
        source: source.nodeId,
        sourceHandle: source.portId,
        target: target.nodeId,
        targetHandle: target.portId,
        type: 'default',
      }
      addEdge(edge)
    },
    [connectedPorts, addEdge, takeSnapshot],
  )

  /**
   * Remove the activated edge as an undoable edit.
   * @param _ - Mouse event supplied by React Flow.
   * @param edge - Double-clicked edge.
   */
  const onEdgeDoubleClick = useCallback(
    (_: MouseEvent, edge: Edge) => {
      takeSnapshot()
      removeEdge(edge.id)
    },
    [removeEdge, takeSnapshot],
  )

  /** Add a default splitter at the viewport center and capture undo history. */
  const handleAddSplitter = useCallback(() => {
    takeSnapshot()
    addNode({
      id: makeId(),
      type: 'splitterNode',
      position: getViewportCenter(),
      data: createSplitterData(),
    })
  }, [takeSnapshot, getViewportCenter, addNode])

  /** Add an unlimited source near the viewport center and capture undo history. */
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

  /** Add a default electric recipe machine near the viewport center. */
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

  /** Add a blank custom recipe machine near the viewport center. */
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

  /** Add a maximizing delivery endpoint near the viewport center. */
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

  /** Capture undo history before clearing the editable graph. */
  const handleClear = useCallback(() => {
    takeSnapshot()
    clearAll()
  }, [takeSnapshot, clearAll])

  /** Delete selected nodes and edges as one undoable edit. */
  const handleDeleteSelected = useCallback(() => {
    takeSnapshot()
    deleteSelected()
  }, [takeSnapshot, deleteSelected])

  /** Delete the selected edges as one undoable edit. */
  const handleDeleteSelectedEdges = useCallback(() => {
    takeSnapshot()
    deleteSelectedEdges()
  }, [takeSnapshot, deleteSelectedEdges])

  /** Delete selected nodes and their incident edges as one undoable edit. */
  const handleDeleteSelectedNodes = useCallback(() => {
    takeSnapshot()
    deleteSelected('nodes')
  }, [takeSnapshot, deleteSelected])

  /** Select all graph nodes and edges. */
  const handleSelectAll = useCallback(() => {
    setSelection({ type: 'all' })
  }, [setSelection])

  /** Clear the current node and edge selections. */
  const handleClearSelection = useCallback(() => {
    setSelection({ type: 'none' })
  }, [setSelection])

  /** Invert selection independently for every node and edge. */
  const handleInvertSelection = useCallback(() => {
    setSelection({ type: 'invert' })
  }, [setSelection])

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
    handleInvertSelection,
  }
}
