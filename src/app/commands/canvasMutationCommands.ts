import type { Edge } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import type { Command } from './command'
import { canvasShortcuts } from './shortcutMetadata'

/** Existing mutation owners and document-entry policy; no graph or history is owned here. */
interface CanvasMutationBindings {
  nodes: readonly GraphNode[]
  edges: readonly Edge[]
  request: RequestDocumentEdit
  /** Delete selected nodes and edges from the canvas. */
  handleDeleteSelected: () => void
  /** Delete the selected nodes and their incident edges. */
  handleDeleteSelectedNodes: () => void
  /** Delete only the selected edges. */
  handleDeleteSelectedEdges: () => void
  /** Fill in eligible connections among selected nodes. */
  handleAutoFillSelected: () => void
  /** Clear the current canvas. */
  handleClear: () => void
  /** Ask for confirmation before replacing the document. */
  confirmReplace: () => boolean
  /** Advance the session identity so stale operations are rejected. */
  invalidateDocumentIdentity: () => void
  /** Cancel pending draft leave requests. */
  resetGuard: () => void
  /** Clear workspace state tied to the document being replaced. */
  resetWorkspace: () => void
}

/** Share existing canvas mutation availability and entry guards across user entry points.
 * @param bindings - Current selection and real canvas, recipe, session and workspace actions.
 * @returns Five bound commands; Clear remains an undoable edit of the current document.
 */
export function createCanvasMutationCommands(bindings: CanvasMutationBindings) {
  /**
   * Wrap a canvas mutation in the draft leave guard.
   * @param action - Mutation to invoke after authorization.
   * @returns Command callback that requests draft authorization.
   */
  const guarded = (action: () => void) => () => {
    bindings.request(action)
  }
  const hasSelectedNodes = bindings.nodes.some(node => node.selected)
  return {
    delete: {
      ...canvasShortcuts.delete,
      id: 'edit.delete',
      danger: true,
      icon: 'trash',
      enabled: hasSelectedNodes || bindings.edges.some(edge => edge.selected),
      run: guarded(bindings.handleDeleteSelected),
    },
    deleteNodes: {
      id: 'edit.deleteNodes',
      danger: true,
      labelKey: 'action.deleteNodes',
      icon: 'trash',
      enabled: hasSelectedNodes,
      run: guarded(bindings.handleDeleteSelectedNodes),
    },
    deleteEdges: {
      id: 'edit.deleteEdges',
      danger: true,
      labelKey: 'action.deleteEdges',
      icon: 'unlink',
      enabled: bindings.edges.some(edge => edge.selected),
      run: guarded(bindings.handleDeleteSelectedEdges),
    },
    autoFill: {
      id: 'edit.autoFill',
      labelKey: 'action.autofill',
      icon: 'wand',
      enabled: bindings.nodes.some(node => node.selected && node.type === 'recipeNode'),
      run: guarded(bindings.handleAutoFillSelected),
    },
    clear: {
      id: 'edit.clear',
      danger: true,
      labelKey: 'action.clear',
      icon: 'clear',
      enabled: bindings.nodes.length > 0,
      run: guarded(() => {
        if (!bindings.confirmReplace()) return
        bindings.handleClear()
        bindings.invalidateDocumentIdentity()
        bindings.resetGuard()
        bindings.resetWorkspace()
      }),
    },
  } satisfies Record<'delete' | 'deleteNodes' | 'deleteEdges' | 'autoFill' | 'clear', Command>
}

/** Bound canvas mutation commands, including the Delete/Backspace semantic keys. */
export type CanvasMutationCommands = ReturnType<typeof createCanvasMutationCommands>
