import { useCallback, useRef, type ComponentProps } from 'react'
import ReactFlow, {
  Background,
  BackgroundVariant,
  type Edge,
  type NodeChange,
  type ReactFlowProps,
} from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import {
  PlanningEditorProvider,
  BoundaryCommitProvider,
  BoundaryBatchCommitProvider,
} from '@/features/calculation/contexts/PlanningEditorContext'
import { NetworkInspectorProvider } from '@/features/calculation/contexts/NetworkInspectorContext'
import { RecipeEditorProvider } from '@/features/recipe/contexts/RecipeEditorContext'
import { EndpointEditorProvider } from '@/features/canvas/contexts/EndpointEditorContext'
import { NodeDataProvider } from '@/features/canvas/contexts/NodeDataContext'
import { nodeTypes, edgeTypes } from '@/features/canvas/canvas.flowConfig'
import { FitLoadedGraph } from '@/features/canvas/components/FitLoadedGraph'
import { LocalizedFlowControls } from '@/features/canvas/components/LocalizedFlowControls'
import { UpdateInternalsBridge } from '@/features/canvas/components/UpdateInternalsBridge'
import { GroupFrames } from '@/features/canvas/components/GroupFrames'
import type { NodeGroup } from '@/features/canvas/nodeGroups'

/** Borrow current renderer events and feature values while App retains their owners. */
type CanvasSceneProps = Required<
  Pick<
    ReactFlowProps,
    | 'onNodesChange'
    | 'onEdgesChange'
    | 'onConnect'
    | 'isValidConnection'
    | 'onEdgeDoubleClick'
    | 'onInit'
  >
> & {
  nodes: GraphNode[]
  edges: Edge[]
  groups: NodeGroup[]
  /** Record history before the first position change of a drag. */
  takeDragSnapshot: () => void
  /** Handle a click on empty canvas space. */
  onCanvasClick: () => void
  networkInspector: ComponentProps<typeof NetworkInspectorProvider>['value']
  planning: ComponentProps<typeof PlanningEditorProvider>['value']
  boundaryCommit: ComponentProps<typeof BoundaryCommitProvider>['value']
  boundaryBatchCommit: ComponentProps<typeof BoundaryBatchCommitProvider>['value']
  recipeEditor: ComponentProps<typeof RecipeEditorProvider>['value']
  endpointEditor: ComponentProps<typeof EndpointEditorProvider>['value']
  nodeData: ComponentProps<typeof NodeDataProvider>['value']
  loadedGraphToFit: GraphNode[] | null
  /** Acknowledge completion of viewport fitting for a loaded graph. */
  onLoadedGraphFitted: () => void
  onUpdateNodeInternalsReady: ComponentProps<typeof UpdateInternalsBridge>['onReady']
}

const defaultEdgeOptions = {
  type: 'default',
  style: { stroke: 'var(--edge-default)', strokeWidth: 2 },
  interactionWidth: 20,
}
const fitViewOptions = { padding: 0.2 }
const proOptions = { hideAttribution: true }
const connectionLineStyle = { stroke: 'var(--edge-default)', strokeWidth: 2 }

/** Compose the renderer and feature contexts using application-owned graph and editing capabilities.
 * @param props - Current graph, bound editor actions and renderer lifecycle callbacks.
 * @returns The canvas subtree, sharing the application's existing owner lifetimes.
 */
export function CanvasScene(props: CanvasSceneProps) {
  const { onNodesChange, takeDragSnapshot } = props
  const recordedDrag = useRef(false)
  /** Start a gesture without creating an undo entry for a press and release. */
  const beginDrag = useCallback(() => {
    recordedDrag.current = false
  }, [])
  /**
   * React Flow emits dragging positions only after an actual coordinate change.
   * Record the first such batch before forwarding it to the document owner.
   * @param changes - The renderer's current change batch.
   */
  const changeNodes = useCallback(
    (changes: NodeChange[]) => {
      if (
        !recordedDrag.current &&
        changes.some(change => change.type === 'position' && change.dragging && change.position)
      ) {
        takeDragSnapshot()
        recordedDrag.current = true
      }
      onNodesChange(changes)
    },
    [onNodesChange, takeDragSnapshot],
  )
  return (
    <NetworkInspectorProvider value={props.networkInspector}>
      <PlanningEditorProvider value={props.planning}>
        <BoundaryCommitProvider value={props.boundaryCommit}>
          <BoundaryBatchCommitProvider value={props.boundaryBatchCommit}>
            <RecipeEditorProvider value={props.recipeEditor}>
              <EndpointEditorProvider value={props.endpointEditor}>
                <NodeDataProvider value={props.nodeData}>
                  <ReactFlow
                    deleteKeyCode={null}
                    nodes={props.nodes}
                    edges={props.edges}
                    onNodesChange={changeNodes}
                    onEdgesChange={props.onEdgesChange}
                    minZoom={0.08}
                    maxZoom={1.35}
                    onNodeDragStart={beginDrag}
                    onSelectionDragStart={beginDrag}
                    onConnect={props.onConnect}
                    isValidConnection={props.isValidConnection}
                    onEdgeDoubleClick={props.onEdgeDoubleClick}
                    onPaneClick={props.onCanvasClick}
                    onNodeClick={props.onCanvasClick}
                    defaultEdgeOptions={defaultEdgeOptions}
                    connectionLineStyle={connectionLineStyle}
                    nodeTypes={nodeTypes}
                    edgeTypes={edgeTypes}
                    onInit={props.onInit}
                    fitView
                    fitViewOptions={fitViewOptions}
                    proOptions={proOptions}
                  >
                    {props.loadedGraphToFit && (
                      <FitLoadedGraph
                        nodes={props.loadedGraphToFit}
                        onDone={props.onLoadedGraphFitted}
                      />
                    )}
                    <UpdateInternalsBridge onReady={props.onUpdateNodeInternalsReady} />
                    <Background
                      variant={BackgroundVariant.Dots}
                      gap={24}
                      size={1}
                      color="var(--canvas-dot)"
                    />
                    <GroupFrames groups={props.groups} />
                    <LocalizedFlowControls />
                  </ReactFlow>
                </NodeDataProvider>
              </EndpointEditorProvider>
            </RecipeEditorProvider>
          </BoundaryBatchCommitProvider>
        </BoundaryCommitProvider>
      </PlanningEditorProvider>
    </NetworkInspectorProvider>
  )
}
