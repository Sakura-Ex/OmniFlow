import { mapGraphNodeData } from '@/common/utils/graphNode'
import { assertRecipeNodeData } from '@/common/schemas/recipe.schema'
import type { NodeGroup } from '../nodeGroups'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import type { NodeDisplayMode } from '@/common/types/nodeDisplay'
import { calculationDocumentKey } from '@/features/calculation/calculationSession'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import type { NetworkConfiguration } from '@/common/schemas/network.schema'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import type { UnitSnapshot } from '@/common/types/units'
import type { GlobalResourceTableState } from '@/common/types/registry'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { normalizeGraph } from '@/features/canvas/graphDocument'
import { useState, useSyncExternalStore } from 'react'
import { createHistory } from '@/common/utils/history'
import { documentKey } from '@/common/utils/saveBaseline'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { DocumentSlice } from '../store/document.types'
import { deepClone, stripState } from '@/features/canvas/canvas.utils'
import { detachRenderedGraph } from '../detachRenderedGraph'

/** Canvas-owned inputs captured together before reading the other document owners. */
export type HistoryDocumentInput = Readonly<
  Pick<DocumentSlice, 'nodes' | 'edges' | 'groups' | 'networkConfiguration'>
>

/** A snapshot of node/edge state for undo/redo history. */
type Snapshot = {
  nodeDisplayMode: NodeDisplayMode
  groups: NodeGroup[]
  nodes: Node[]
  edges: Edge[]
  networkConfiguration: NetworkConfiguration
  environment: UnitSnapshot
  registry: Pick<GlobalResourceTableState, 'categories' | 'overrides' | 'entries'>
}

/** Controlled graph setters for a mounted canvas. */
type GraphSetters = Pick<DocumentSlice, 'setNodes' | 'setEdges'>

/** Parameters for the `useUndoRedo` hook. */
type UseUndoRedoParams = GraphSetters & {
  historyLimit?: number
}

/**
 * Provides undo/redo history tracking for canvas node/edge state.
 *
 * @param root0 - Hook parameters.
 * @param root0.setNodes - State setter for nodes.
 * @param root0.setEdges - State setter for edges.
 * @param root0.historyLimit - Maximum number of snapshots kept in the undo stack (defaults to 20).
 * @returns An object with `takeSnapshot`, `undo` and `redo` functions.
 */
export function useUndoRedo({ setNodes, setEdges, historyLimit = 20 }: UseUndoRedoParams) {
  const [history] = useState(() =>
    createHistory({
      /**
       * Capture the editable document across stores before a history change.
       * @returns The current document snapshot for history.
       */
      capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
      /**
       * Restore the snapshot and preserve selection for surviving IDs.
       * @param snapshot - Document snapshot restored as one history operation.
       */
      restore: (snapshot: Snapshot) => {
        const canvas = useCanvasStore.getState()
        const selectedNodes = new Set(
          canvas.nodes.filter(node => node.selected).map(node => node.id),
        )
        const selectedEdges = new Set(
          canvas.edges.filter(edge => edge.selected).map(edge => edge.id),
        )
        restoreSnapshot(snapshot, { setNodes, setEdges })
        setNodes(snapshot.nodes.map(node => ({ ...node, selected: selectedNodes.has(node.id) })))
        setEdges(snapshot.edges.map(edge => ({ ...edge, selected: selectedEdges.has(edge.id) })))
      },
      limit: historyLimit,
    }),
  )
  useSyncExternalStore(history.subscribe, history.getRevision, history.getRevision)
  return {
    canUndo: history.canUndo(),
    canRedo: history.canRedo(),
    takeSnapshot: history.takeSnapshot,
    commitEdit: history.commit,
    clearHistory: history.clear,
    undo: history.undo,
    redo: history.redo,
  }
}

/**
 * Capture editable recipes from their owner, not stale canvas node data.
 * @returns Cloned nodes enriched with authoritative editable recipes.
 * @param nodes - Canvas nodes.
 */
export function captureNodes(nodes: Node[]): Node[] {
  const recipes = useRecipeStore.getState().dumpAll()
  return stripState(
    deepClone(
      nodes.map(node => {
        if (node.type !== 'recipeNode') return mapGraphNodeData(node, stripCalculationResults)
        const recipe = recipes[node.id]
        if (!recipe) throw new Error(`Missing recipe: ${node.id}`)
        return { ...node, data: stripCalculationResults(recipe) }
      }),
    ),
  )
}

/**
 * Atomically replace recipe identities when restoring a graph snapshot.
 * @param nodes - Canvas nodes.
 */
export function restoreRecipes(nodes: Node[]): void {
  const graph = normalizeGraph(nodes, [])
  useRecipeStore.setState({ recipes: {} })
  useRecipeStore.getState().loadAll(graph.recipes)
}

/** Capture complete Canvas input and the environment that gives quantities their meaning.
 * @param input - Canvas fields from one state read, or an explicit candidate graph.
 * @returns Independent document snapshot.
 */
export function captureDocumentSnapshot(input: HistoryDocumentInput): Snapshot {
  const { categories, overrides, entries } = useGlobalResourceTable.getState()
  return {
    nodeDisplayMode: useNodeDisplayStore.getState().mode,
    groups: structuredClone(input.groups),
    nodes: captureNodes(input.nodes),
    edges: stripState(deepClone(input.edges)),
    networkConfiguration: structuredClone(input.networkConfiguration),
    environment: structuredClone(useSettingsStore.getState().units),
    registry: structuredClone({ categories, overrides, entries }),
  }
}

/** Restore document owners before the caller publishes the restored graph.
 * @param snapshot - Complete historical document.
 * @param graph - Controlled graph setters when the renderer is mounted.
 */
export function restoreSnapshot(snapshot: Snapshot, graph?: GraphSetters): void {
  const canvas = useCanvasStore.getState()
  const settings = useSettingsStore.getState()
  const recipes = Object.fromEntries(
    snapshot.nodes
      .filter(node => node.type === 'recipeNode')
      .map(node => {
        assertRecipeNodeData(node.data)
        return [node.id, node.data]
      }),
  )
  const sameCalculation =
    calculationDocumentKey(
      canvas.nodes,
      canvas.edges,
      useRecipeStore.getState().recipes,
      canvas.networkConfiguration,
      settings.units,
    ) ===
    calculationDocumentKey(
      snapshot.nodes,
      snapshot.edges,
      recipes,
      snapshot.networkConfiguration,
      snapshot.environment,
    )
  if (graph && documentKey(settings.units) !== documentKey(snapshot.environment)) {
    detachRenderedGraph(graph)
  }
  useNodeDisplayStore.getState().restoreMode(snapshot.nodeDisplayMode)
  useCanvasStore.setState({ groups: structuredClone(snapshot.groups) })
  if (sameCalculation) {
    // Avoid emptying recipe identities during a presentation-only restoration:
    // subscriptions would otherwise cancel a still-valid in-flight calculation.
    if (
      JSON.stringify(useGlobalResourceTable.getState().entries) !==
        JSON.stringify(snapshot.registry.entries) ||
      JSON.stringify(useGlobalResourceTable.getState().categories) !==
        JSON.stringify(snapshot.registry.categories) ||
      JSON.stringify(useGlobalResourceTable.getState().overrides) !==
        JSON.stringify(snapshot.registry.overrides)
    ) {
      useGlobalResourceTable.getState().restore(structuredClone(snapshot.registry))
    }
    useRecipeStore.getState().loadAll(recipes)
    return
  }
  canvas.setNetworkConfiguration(structuredClone(snapshot.networkConfiguration))
  canvas.invalidateCalculation()
  useRecipeStore.setState({ recipes: {} })
  useGlobalResourceTable.getState().restore(structuredClone(snapshot.registry))
  settings.setEnvironment(snapshot.environment)
  restoreRecipes(snapshot.nodes)
}
