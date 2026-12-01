import { configureEndpointPorts } from '@/features/calculation/endpointConfiguration'
import {
  emptyNetworkConfiguration,
  type NetworkConfiguration,
} from '@/common/schemas/network.schema'
import { useSettingsStore } from '@/features/settings/settings.store'
import type { UnitSnapshot } from '@/common/types/units'
import { normalizeGraph } from '@/features/canvas/graphDocument'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useLayoutEffect, useRef, useCallback } from 'react'
import { applyEdgeChanges, type Edge, type EdgeChange } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import type { CanvasStore } from '../canvas.store.types'

/** Keep imperative graph readers current during the same event as a store write.
 * @returns Stable refs updated synchronously by the graph owner.
 */
export function useCanvasGraphRefs() {
  const nodesRef = useRef<Node[]>([])
  const edgesRef = useRef<Edge[]>([])
  /** Mirror the graph published by the owner, including setter-side projection.
   * @param state - Store notification state, or the current graph when a command finishes.
   */
  const syncGraphRefsFromStore = useCallback((state: CanvasStore = useCanvasStore.getState()) => {
    nodesRef.current = state.nodes
    edgesRef.current = state.edges
  }, [])
  useLayoutEffect(() => {
    syncGraphRefsFromStore()
    return useCanvasStore.subscribe(syncGraphRefsFromStore)
  }, [syncGraphRefsFromStore])
  return { nodesRef, edgesRef, syncGraphRefsFromStore }
}

/**
 * Manages React Flow node/edge state and synchronises it with the canvas store.
 *
 * @param initialNodes  Nodes to seed the store with on first render.
 * @param initialEdges  Edges to seed the store with on first render.
 * @param initialConfiguration - Explicit starter policies, without implicit external supply.
 * @param initialEnvironment - Unit definitions belonging to the starter document.
 * @returns An object containing the current `nodes`, `edges`, their setters,
 *          React Flow-compatible change handlers (`onNodesChange`,
 *          `onEdgesChange`), and mutable refs (`nodesRef`, `edgesRef`).
 */
export function useCanvasState(
  initialNodes: Node[],
  initialEdges: Edge[],
  initialConfiguration?: NetworkConfiguration,
  initialEnvironment?: UnitSnapshot,
) {
  const nodes = useCanvasStore(s => s.nodes)
  const edges = useCanvasStore(s => s.edges)
  const setNodes = useCanvasStore(s => s.setNodes)
  const onNodesChange = useCanvasStore(s => s.applyNodeChanges)
  const setEdges = useCanvasStore(s => s.setEdges)
  const setNetworkConfiguration = useCanvasStore(s => s.setNetworkConfiguration)

  const { nodesRef, edgesRef, syncGraphRefsFromStore } = useCanvasGraphRefs()

  const initRef = useRef(false)
  useLayoutEffect(() => {
    if (initRef.current) return
    if (initialEnvironment) useSettingsStore.getState().setEnvironment(initialEnvironment)
    const graph = normalizeGraph(initialNodes, initialEdges, {})
    useRecipeStore.getState().loadAll(graph.recipes)
    setNodes(graph.nodes)
    setEdges(graph.edges)
    setNetworkConfiguration(
      graph.nodes.reduce(
        (configuration, node) =>
          configureEndpointPorts(configuration, node, useSettingsStore.getState().units),
        initialConfiguration ?? emptyNetworkConfiguration(),
      ),
    )
    initRef.current = true
  }, [
    initialNodes,
    initialEdges,
    initialConfiguration,
    initialEnvironment,
    setNodes,
    setEdges,
    setNetworkConfiguration,
  ])

  /**
   * Apply React Flow edge changes to the latest canvas edges.
   * @param changes - Edge change batch from React Flow.
   */
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      setEdges(applyEdgeChanges(changes, edgesRef.current))
    },
    [edgesRef, setEdges],
  )

  return {
    nodes,
    setNodes,
    onNodesChange,
    edges,
    setEdges,
    onEdgesChange,
    nodesRef,
    edgesRef,
    syncGraphRefsFromStore,
  }
}
