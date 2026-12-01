import { useCallback, useRef, useState } from 'react'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type {
  EndpointRole,
  RecipeNodeData,
  SourceNodeData,
  TargetNodeData,
  EndpointPortPatch,
} from '@/common/types/recipe'
import type { EndpointEditorTarget } from '@/features/canvas/contexts/EndpointEditorContext'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { replaceEndpointBoundaries } from '@/features/calculation/endpointBoundary'
import type { Boundary } from '@/features/calculation/networkConfig'
import {
  commitEndpointEditor,
  commitRecipeEditor,
  captureNodeEditor,
  type EditorCommit,
  type EditorFailure,
  type EditorSaveResult,
} from './editorCommit'

/** Application dependencies for opening and committing node edit sessions. */
type UseNodeEditorParams = {
  /**
   * Publish the updated canvas nodes.
   * @param nodes - Replacement list of graph nodes.
   */
  setNodes: (nodes: Node[]) => void
  commitEdit: EditorCommit
  /**
   * Refresh React Flow handle geometry for an edited node.
   * @param nodeId - Identifier of the edited node.
   */
  updateNodeInternals: (nodeId: string) => void
  /**
   * Notify the workspace about a rejected editor update.
   * @param reason - Editor rejection code.
   */
  onError: (reason: EditorFailure) => void
}

/** Publish a complete editor session and expose the current value to queued callbacks.
 * @returns The rendered session, its synchronous counterpart and the session publisher.
 */
function useEditorSession<T>() {
  const [session, setSession] = useState<T | null>(null)
  const active = useRef<T | null>(null)
  const publish = useCallback((next: T | null) => {
    active.current = next
    setSession(next)
  }, [])
  return [session, active, publish] as const
}

/** Coordinate node drafts and immediate boundary edits through the document transaction.
 * @param params - Canvas mutations, history transaction and failure reporting.
 * @param params.setNodes - Apply authoritative canvas node changes.
 * @param params.commitEdit - Commit one atomic history entry.
 * @param params.updateNodeInternals - Refresh ReactFlow handles after a successful edit.
 * @param params.onError - Present a localized failure while preserving the draft.
 * @returns Editor targets, draft actions and history-aware single/batch boundary commits.
 */
export function useNodeEditor({
  setNodes,
  commitEdit,
  updateNodeInternals,
  onError,
}: UseNodeEditorParams) {
  const sessionId = useRef(0)
  const [editingNode, activeRecipe, setEditingNode] = useEditorSession<{
    id: string
    data: RecipeNodeData
    sessionId: number
    baseline: string
  }>()
  const [editingEndpoint, activeEndpoint, setEditingEndpoint] = useEditorSession<
    EndpointEditorTarget & { sessionId: number; baseline: string }
  >()

  /**
   * Apply endpoint boundary changes as one history entry when any value differs.
   * @param nodeId - Endpoint node identifier.
   * @param boundaries - Boundary changes indexed by port identifier.
   */
  const commitBoundaries = useCallback(
    (nodeId: string, boundaries: Record<string, Boundary>) => {
      const canvas = useCanvasStore.getState()
      if (!canvas.nodes.some(node => node.id === nodeId)) return
      const next = replaceEndpointBoundaries(canvas.networkConfiguration, nodeId, boundaries)
      if (JSON.stringify(next) === JSON.stringify(canvas.networkConfiguration)) return
      commitEdit(() => canvas.setNetworkConfiguration(next))
    },
    [commitEdit],
  )
  /**
   * Apply one endpoint boundary through the batch commit path.
   * @param nodeId - Endpoint node identifier.
   * @param portId - Identifier of the port to update.
   * @param boundary - New boundary setting.
   */
  const commitBoundary = useCallback(
    (nodeId: string, portId: string, boundary: Boundary) => {
      commitBoundaries(nodeId, { [portId]: boundary })
    },
    [commitBoundaries],
  )

  /**
   * Open a recipe editor session using a copy of the current recipe.
   * @param id - Recipe node identifier.
   */
  const handleEditNode = useCallback(
    (id: string) => {
      const current = captureNodeEditor(id)
      if (!current?.recipe) {
        onError('missing')
        return
      }
      setEditingNode({
        id,
        data: structuredClone(current.recipe),
        sessionId: ++sessionId.current,
        baseline: current.baseline,
      })
    },
    [onError, setEditingNode],
  )
  /** Clear the active recipe editor target. */
  const handleCloseEditor = useCallback(() => setEditingNode(null), [setEditingNode])
  /**
   * Commit a recipe draft and refresh its editor baseline and handle measurements.
   * @param id - Recipe node identifier.
   * @param data - Proposed recipe data.
   * @returns Commit outcome, including a reason when the draft cannot be applied.
   */
  const handleSaveEditor = useCallback(
    (id: string, data: RecipeNodeData): EditorSaveResult => {
      if (!editingNode || activeRecipe.current !== editingNode)
        return { ok: false, reason: 'conflict' }
      if (editingNode.id !== id) {
        onError('conflict')
        return { ok: false, reason: 'conflict' }
      }
      const result = commitRecipeEditor(id, data, editingNode.baseline, commitEdit, setNodes)
      if (!result.ok) {
        if (result.reason === 'internal')
          console.error('Node editor commit failed', {
            kind: 'recipe',
            nodeId: id,
            cause: result.cause,
          })
        if (activeRecipe.current === editingNode) onError(result.reason)
        return result
      }
      if (activeRecipe.current === editingNode) {
        const current = captureNodeEditor(id)
        setEditingNode(
          current?.recipe
            ? { ...editingNode, data: structuredClone(current.recipe), baseline: current.baseline }
            : null,
        )
      }
      updateNodeInternals(id)
      return result
    },
    [editingNode, activeRecipe, commitEdit, setNodes, updateNodeInternals, onError, setEditingNode],
  )

  /**
   * Open an endpoint editor session using the latest available node data.
   * @param id - Endpoint node identifier.
   * @param role - Source or target role for the editor.
   * @param data - Fallback data supplied by the caller.
   */
  const handleEditEndpoint = useCallback(
    (id: string, role: EndpointRole, data: SourceNodeData | TargetNodeData) => {
      const captured = captureNodeEditor(id)
      if (captured === null) {
        onError('missing')
        return
      }
      const { node } = captured
      const current = node.type === 'sourceNode' || node.type === 'targetNode' ? node.data : data
      setEditingEndpoint({
        id,
        role,
        data: structuredClone(current),
        baseline: captured.baseline,
        sessionId: ++sessionId.current,
      })
    },
    [onError, setEditingEndpoint],
  )
  /** Clear the active endpoint editor target. */
  const handleCloseEndpointEditor = useCallback(
    () => setEditingEndpoint(null),
    [setEditingEndpoint],
  )
  /**
   * Commit endpoint port changes and refresh the draft baseline and handle measurements.
   * @param id - Endpoint node identifier.
   * @param patch - Proposed endpoint port changes.
   * @returns Commit outcome, including a reason when the draft cannot be applied.
   */
  const handleSaveEndpoint = useCallback(
    (id: string, patch: EndpointPortPatch): EditorSaveResult => {
      if (!editingEndpoint || activeEndpoint.current !== editingEndpoint)
        return { ok: false, reason: 'conflict' }
      if (editingEndpoint.id !== id) {
        onError('conflict')
        return { ok: false, reason: 'conflict' }
      }
      const result = commitEndpointEditor(id, patch, editingEndpoint.baseline, commitEdit, setNodes)
      if (!result.ok) {
        if (result.reason === 'internal')
          console.error('Node editor commit failed', {
            kind: 'endpoint',
            nodeId: id,
            cause: result.cause,
          })
        if (activeEndpoint.current === editingEndpoint) onError(result.reason)
        return result
      }
      if (activeEndpoint.current === editingEndpoint) {
        const current = captureNodeEditor(id)
        const node = current?.node
        setEditingEndpoint(
          current && (node?.type === 'sourceNode' || node?.type === 'targetNode')
            ? { ...editingEndpoint, data: structuredClone(node.data), baseline: current.baseline }
            : null,
        )
      }
      updateNodeInternals(id)
      return result
    },
    [
      editingEndpoint,
      activeEndpoint,
      commitEdit,
      setNodes,
      updateNodeInternals,
      onError,
      setEditingEndpoint,
    ],
  )

  return {
    editingNode,
    handleEditNode,
    handleCloseEditor,
    handleSaveEditor,
    editingEndpoint,
    handleEditEndpoint,
    handleCloseEndpointEditor,
    handleSaveEndpoint,
    commitBoundary,
    commitBoundaries,
  }
}
