import type { GraphNode as Node, GraphNodeOf } from '@/common/types/graphNode'
import type { Edge, NodeChange } from 'reactflow'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { NetworkConfiguration } from '@/common/schemas/network.schema'
import type { NodeGroup } from '../nodeGroups'

/** Graph inputs and lifecycle operations, including their cross-slice root updates. */
export type DocumentSlice = {
  groups: NodeGroup[]
  setGroups: (groups: NodeGroup[]) => void
  networkConfiguration: NetworkConfiguration
  setNetworkConfiguration: (configuration: NetworkConfiguration) => void
  /** Update one existing recipe machine's operation bound using current document inputs. */
  setMachineOperatingUpper: (id: string, value: number | null) => void
  /** All React Flow nodes currently on the canvas. */
  nodes: Node[]
  /** All React Flow edges currently on the canvas. */
  edges: Edge[]
  /** Replace all nodes on the canvas. */
  setNodes: (nodes: Node[]) => void
  /** Apply a renderer change batch against the latest canvas nodes. */
  applyNodeChanges: (changes: NodeChange[]) => void
  /** Replace all edges on the canvas. */
  setEdges: (edges: Edge[]) => void
  /** Append an edge using React Flow's connection deduplication rules. */
  addEdge: (edge: Edge) => void
  /** Remove every edge with the given persistent ID. */
  removeEdge: (id: string) => void
  /** Load a canvas from the database, replacing all state and clearing the dirty flag. */
  loadFromDB: (
    canvasId: string,
    projectId: string,
    nodes: Node[],
    edges: Edge[],
    viewport: { x: number; y: number; zoom: number },
    recipes?: Record<string, RecipeNodeData>,
    configuration?: NetworkConfiguration,
  ) => void
  /** Reset the canvas to its initial empty state (clears nodes, edges, and metadata). */
  resetCanvas: () => void
  /** Append a single node to the canvas. */
  addNode: (node: Node) => void
  /** Add a recipe node and register its recipe data in the recipe store. */
  addRecipeNode: (id: string, nodeData: RecipeNodeData, newNode: GraphNodeOf<'recipeNode'>) => void
  /** Delete all currently selected nodes and their connected edges. */
  deleteSelected: (scope?: 'all' | 'nodes') => void
  /** Delete all currently selected edges without removing nodes. */
  deleteSelectedEdges: () => void
  /** Clear all nodes, edges, and calculation state from the canvas. */
  clearAll: () => void
  /** Merge partial data into a node and update its edges if a handle reconnection occurred. */
  updateNodeData: (nodeId: string, nextData: Record<string, unknown>) => void
}
