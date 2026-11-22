import { memo, type ComponentType } from 'react'
import type { NodeProps } from 'reactflow'
import type { GraphNodeOf, NodeType } from '@/common/types/graphNode'
import { RecipeNode } from '@/features/canvas/components/nodes/RecipeNode'
import { SourceNode } from '@/features/canvas/components/nodes/SourceNode'
import { TargetNode } from '@/features/canvas/components/nodes/TargetNode'
import { CustomEdge } from '@/features/canvas/components/CustomEdge'
import { SplitterNode } from '@/features/canvas/components/nodes/SplitterNode'

/** Map of custom node type identifiers to their React components. */
export const nodeTypes = Object.freeze({
  recipeNode: memo(RecipeNode),
  sourceNode: memo(SourceNode),
  targetNode: memo(TargetNode),
  splitterNode: memo(SplitterNode),
} satisfies { [K in NodeType]: ComponentType<NodeProps<GraphNodeOf<K>['data']>> })

/** Map of custom edge type identifiers to their React components. */
export const edgeTypes = Object.freeze({
  default: memo(CustomEdge),
})
