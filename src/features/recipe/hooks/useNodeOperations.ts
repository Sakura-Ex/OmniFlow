import { configureEndpointPorts } from '@/features/calculation/endpointConfiguration'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useCallback } from 'react'
import type { RefObject } from 'react'
import { publishGraphRefs } from '@/common/utils/graphRefs'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { computeAutoFillEndpoints } from '@/features/calculation/autoFillEndpoints'

/** Parameters for the `useNodeOperations` hook. */
type UseNodeOperationsParams = {
  nodesRef: RefObject<Node[]>
  edgesRef: RefObject<Edge[]>
  syncGraphRefsFromStore?: () => void
  setNodes: (nodes: Node[]) => void
  setEdges: (edges: Edge[]) => void
  takeSnapshot: () => void
  lastSystemInputs: Record<string, number>
  lastSystemOutputs: Record<string, number>
}

/**
 * Generate a unique node identifier.
 * @returns A unique node ID string.
 */
function makeId() {
  return `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
}

/**
 * Provides utility actions for updating recipe node data and auto-filling endpoints.
 *
 * @param root0 - Hook parameters.
 * @param root0.nodesRef - Mutable ref holding the current node array.
 * @param root0.edgesRef - Mutable ref holding the current edge array.
 * @param root0.syncGraphRefsFromStore - Read the owner's published arrays when using store-backed refs.
 * @param root0.setNodes - State setter for nodes.
 * @param root0.setEdges - State setter for edges.
 * @param root0.takeSnapshot - Pushes the current state onto the undo stack.
 * @param root0.lastSystemInputs - Last computed system input rates.
 * @param root0.lastSystemOutputs - Last computed system output rates.
 * @returns An object containing:
 *  - `updateNodeData` - apply a partial data patch to a node and take a snapshot.
 *  - `autoFillEndpoints` - compute and add missing source/target endpoints for a recipe node.
 *  - `handleAutoFillSelected` - run `autoFillEndpoints` on every currently-selected recipe node.
 */
export function useNodeOperations({
  nodesRef,
  edgesRef,
  syncGraphRefsFromStore,
  setNodes,
  setEdges,
  takeSnapshot,
  lastSystemInputs,
  lastSystemOutputs,
}: UseNodeOperationsParams) {
  const storeUpdateNodeData = useCanvasStore(state => state.updateNodeData)
  const setNetworkConfiguration = useCanvasStore(state => state.setNetworkConfiguration)
  /** Capture an undo snapshot before applying a node patch. */
  const updateNodeData = useCallback(
    (nodeId: string, nextData: Record<string, unknown>) => {
      takeSnapshot()
      storeUpdateNodeData(nodeId, nextData)
    },
    [takeSnapshot, storeUpdateNodeData],
  )

  /** Build missing endpoints for the requested recipes against the progressively updated graph. */
  const fillNodes = useCallback(
    (ids: string[]) => {
      let nextNodes = nodesRef.current,
        nextEdges = edgesRef.current
      let configuration = useCanvasStore.getState().networkConfiguration
      const environment = useSettingsStore.getState().units
      for (const nodeId of ids) {
        const recipeNode = nextNodes.find(node => node.id === nodeId)
        if (!recipeNode || recipeNode.type !== 'recipeNode') continue
        const recipe = useRecipeStore.getState().recipes[nodeId]
        if (!recipe) throw new Error(`Missing recipe: ${nodeId}`)
        const result = computeAutoFillEndpoints({
          nodeId,
          configuration,
          recipeNodeData: recipe,
          environment,
          allNodes: nextNodes,
          allEdges: nextEdges,
          lastSystemInputs,
          lastSystemOutputs,
          makeId,
        })
        if (!result.nodesToAdd.length && !result.edgesToAdd.length) continue
        nextNodes = [...nextNodes, ...result.nodesToAdd]
        nextEdges = [...nextEdges, ...result.edgesToAdd]
        configuration = result.nodesToAdd.reduce(
          (current, node) => configureEndpointPorts(current, node, environment),
          configuration,
        )
      }
      if (nextNodes === nodesRef.current && nextEdges === edgesRef.current) return
      takeSnapshot()
      setNodes(nextNodes)
      setNetworkConfiguration(configuration)
      setEdges(nextEdges)
      publishGraphRefs(
        { nodesRef, edgesRef },
        { nodes: nextNodes, edges: nextEdges },
        syncGraphRefsFromStore,
      )
    },
    [
      nodesRef,
      edgesRef,
      syncGraphRefsFromStore,
      setNodes,
      setEdges,
      takeSnapshot,
      lastSystemInputs,
      lastSystemOutputs,
      setNetworkConfiguration,
    ],
  )
  /** Fill eligible unconnected ports for one recipe node. */
  const autoFillEndpoints = useCallback((nodeId: string) => fillNodes([nodeId]), [fillNodes])
  /** Fill eligible ports for the recipe nodes selected at execution time. */
  const handleAutoFillSelected = useCallback(() => {
    fillNodes(
      nodesRef.current
        .filter(node => node.selected && node.type === 'recipeNode')
        .map(node => node.id),
    )
  }, [nodesRef, fillNodes])

  return { updateNodeData, autoFillEndpoints, handleAutoFillSelected }
}
