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
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { replaceEndpointBoundaries } from '@/features/calculation/endpointBoundary'
import type { Boundary } from '@/features/calculation/networkConfig'
import {
  commitEndpointEditor,
  commitRecipeEditor,
  captureNodeEditor,
  type EditorCommit,
  type EditorFailure,
} from './editorCommit'

/** Application dependencies for opening and committing node edit sessions. */
type UseNodeEditorParams = {
  setNodes: (nodes: Node[]) => void
  commitEdit: EditorCommit
  updateNodeInternals: (nodeId: string) => void
  onError: (reason: EditorFailure) => void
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
  const [editingNode, setEditingNode] = useState<{
    id: string
    data: RecipeNodeData
    sessionId: number
  } | null>(null)
  const [editingEndpoint, setEditingEndpoint] = useState<
    (EndpointEditorTarget & { sessionId: number }) | null
  >(null)
  const [recipeBaseline, setRecipeBaseline] = useState<string | null>(null)
  const [endpointBaseline, setEndpointBaseline] = useState<string | null>(null)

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
  const commitBoundary = useCallback(
    (nodeId: string, portId: string, boundary: Boundary) => {
      commitBoundaries(nodeId, { [portId]: boundary })
    },
    [commitBoundaries],
  )

  const handleEditNode = useCallback(
    (id: string) => {
      const current = captureNodeEditor(id)
      const recipe = useRecipeStore.getState().recipes[id]
      if (current === null || !recipe) {
        onError('missing')
        return
      }
      setRecipeBaseline(current.baseline)
      setEditingNode({ id, data: structuredClone(recipe), sessionId: ++sessionId.current })
    },
    [onError],
  )
  const handleCloseEditor = useCallback(() => setEditingNode(null), [])
  const handleSaveEditor = useCallback(
    (id: string, data: RecipeNodeData) => {
      const result = commitRecipeEditor(
        id,
        data,
        editingNode?.id === id ? recipeBaseline : null,
        commitEdit,
        setNodes,
      )
      if (!result.ok) {
        if (result.reason === 'internal')
          console.error('Node editor commit failed', {
            kind: 'recipe',
            nodeId: id,
            cause: result.cause,
          })
        onError(result.reason)
        return result
      }
      setRecipeBaseline(captureNodeEditor(id)?.baseline ?? null)
      setEditingNode(
        previous =>
          previous && { ...previous, data: structuredClone(useRecipeStore.getState().recipes[id]) },
      )
      updateNodeInternals(id)
      return result
    },
    [editingNode, recipeBaseline, commitEdit, setNodes, updateNodeInternals, onError],
  )

  const handleEditEndpoint = useCallback(
    (id: string, role: EndpointRole, data: SourceNodeData | TargetNodeData) => {
      const captured = captureNodeEditor(id)
      if (captured === null) {
        onError('missing')
        return
      }
      setEndpointBaseline(captured.baseline)
      const { node } = captured
      const current = node.type === 'sourceNode' || node.type === 'targetNode' ? node.data : data
      setEditingEndpoint({
        id,
        role,
        data: structuredClone(current),
        sessionId: ++sessionId.current,
      })
    },
    [onError],
  )
  const handleCloseEndpointEditor = useCallback(() => setEditingEndpoint(null), [])
  const handleSaveEndpoint = useCallback(
    (id: string, patch: EndpointPortPatch) => {
      const result = commitEndpointEditor(
        id,
        patch,
        editingEndpoint?.id === id ? endpointBaseline : null,
        commitEdit,
        setNodes,
      )
      if (!result.ok) {
        if (result.reason === 'internal')
          console.error('Node editor commit failed', {
            kind: 'endpoint',
            nodeId: id,
            cause: result.cause,
          })
        onError(result.reason)
        return result
      }
      const current = captureNodeEditor(id)
      setEndpointBaseline(current?.baseline ?? null)
      const node = current?.node
      if (node?.type === 'sourceNode' || node?.type === 'targetNode')
        setEditingEndpoint(
          previous => previous && { ...previous, data: structuredClone(node.data) },
        )
      updateNodeInternals(id)
      return result
    },
    [editingEndpoint, endpointBaseline, commitEdit, setNodes, updateNodeInternals, onError],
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
