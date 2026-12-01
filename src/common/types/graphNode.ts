import type { Node as ReactFlowNode } from 'reactflow'
import type { RecipeNodeData, SourceNodeData, TargetNodeData } from './recipe'
import type { SplitterNodeData } from './splitter'
import type { CalculationNodeResult } from './api'

/** Optional recipe rendering projection; authoritative editing data lives in the recipe store. */
type RecipeViewData = Partial<RecipeNodeData> & { ports?: never; input?: never; capacity?: never }

/** Node kind owns its editable payload; rendering metadata does not erase that relation. */
interface NodeDataByType {
  recipeNode: RecipeViewData
  sourceNode: SourceNodeData & {
    inputs?: never
    outputs?: never
    input?: never
    capacity?: never
    recipe_id?: never
  }
  targetNode: TargetNodeData & {
    inputs?: never
    outputs?: never
    input?: never
    capacity?: never
    recipe_id?: never
  }
  splitterNode: SplitterNodeData
}

/** Supported node kinds, also used by the renderer registration map. */
export type NodeType = keyof NodeDataByType
/** A node with one fixed kind and its corresponding payload. */
export type GraphNodeOf<K extends NodeType> = K extends NodeType
  ? Omit<ReactFlowNode<NodeDataByType[K] & CalculationNodeResult & { label?: string }>, 'type'> & {
      type: K
    }
  : never
/** Closed union used throughout the editable graph and compiler inputs. */
export type GraphNode = { [K in NodeType]: GraphNodeOf<K> }[NodeType]

/** A creation or reconstruction result with complete recipe inputs, unlike a canvas view. */
export type RecipeGraphNode = Omit<GraphNodeOf<'recipeNode'>, 'data'> & {
  data: RecipeNodeData & { label?: string }
}
