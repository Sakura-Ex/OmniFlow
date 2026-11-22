import type { Edge, FitViewOptions, Node, Viewport } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import type { NodeGroup } from '@/features/canvas/nodeGroups'
import type { useWorkspace } from '../workspace/useWorkspace'
import { createAddCommands } from './addCommands'
import { createCanvasMutationCommands } from './canvasMutationCommands'
import { createClipboardCommands } from './clipboardCommands'
import { createHistoryCommands } from './historyCommands'
import { createCommandRegistry } from './registry'
import { useArrangeCommands } from './useArrangeCommands'
import { useFileCommands } from './useFileCommands'
import { useSelectCommands } from './useSelectCommands'
import { useShellCommands } from './useShellCommands'
import { useViewCommands } from './useViewCommands'

/** Current data and narrow capabilities of the existing application owners. */
export interface ApplicationCommandCapabilities {
  nodes: GraphNode[]
  edges: Edge[]
  groups: NodeGroup[]
  request: RequestDocumentEdit
  /** Cancel any action waiting for draft authorization. */
  resetGuard: () => void
  operations: Parameters<typeof createAddCommands>[0] &
    Pick<
      Parameters<typeof createCanvasMutationCommands>[0],
      | 'handleDeleteSelected'
      | 'handleDeleteSelectedNodes'
      | 'handleDeleteSelectedEdges'
      | 'handleClear'
    > &
    Pick<
      Parameters<typeof useSelectCommands>[0],
      'handleSelectAll' | 'handleClearSelection' | 'handleInvertSelection'
    >
  /** Fill in eligible connections among selected nodes. */
  autoFillSelected: () => void
  history: Omit<Parameters<typeof createHistoryCommands>[0], 'request'> & {
    /**
     * Record a graph edit in the current document history.
     * @param action - Synchronous mutation to commit.
     */
    commitEdit: (action: () => void) => void
  }
  clipboard: Omit<Parameters<typeof createClipboardCommands>[0], 'nodes' | 'request'>
  document: Pick<
    Parameters<typeof createCanvasMutationCommands>[0],
    'confirmReplace' | 'invalidateDocumentIdentity'
  > &
    Pick<Parameters<typeof useArrangeCommands>[0], 'getDocumentIdentity'>
  file: Omit<Parameters<typeof useFileCommands>[0], 'request'>
  workspace: Pick<
    ReturnType<typeof useWorkspace>,
    | 'objects'
    | 'properties'
    | 'toggleObjects'
    | 'openProperties'
    | 'closeProperties'
    | 'canReturn'
    | 'returnView'
    | 'reset'
  >
  flow: {
    /** Read the current canvas position and zoom. */
    getViewport: () => Viewport
    /** Read React Flow nodes with their measured dimensions. */
    getMeasuredNodes: () => Node[] | undefined
    /**
     * Fit the canvas viewport to the requested area.
     * @param options - React Flow viewport fit options.
     */
    fitView: (options: FitViewOptions) => void
    /**
     * Change the canvas zoom.
     * @param zoom - Zoom multiplier, where 1 is actual size.
     */
    zoomTo: (zoom: number) => void
  }
  /**
   * Ask for a group name.
   * @param initialName - Current name or an empty string for a new group.
   * @returns Entered name, or null if the user cancels.
   */
  promptGroupName: (initialName: string) => string | null
  onGroupRejected: Parameters<typeof useArrangeCommands>[0]['onGroupRejected']
  /** Calculate the current graph. */
  calculate: () => Promise<void>
  isCalculating: boolean
}

/** Compose command bindings and their UI owners without taking over domain state or IO.
 * @param capabilities - Existing owners; flow capabilities read their ref only on invocation.
 * @returns One registry plus the existing UI state, close actions and shared owner actions.
 */
export function useApplicationCommands(capabilities: ApplicationCommandCapabilities) {
  const { nodes, edges, groups, request, operations, history, workspace, flow } = capabilities
  const { commands: fileCommands, ...file } = useFileCommands({ ...capabilities.file, request })
  const { commands: selectCommands, ...select } = useSelectCommands({
    nodes,
    edges,
    request,
    handleSelectAll: operations.handleSelectAll,
    handleClearSelection: operations.handleClearSelection,
    handleInvertSelection: operations.handleInvertSelection,
    getViewport: flow.getViewport,
  })
  const { commands: arrangeCommands, ...arrange } = useArrangeCommands({
    nodes,
    groups,
    request,
    commitEdit: history.commitEdit,
    getDocumentIdentity: capabilities.document.getDocumentIdentity,
    getMeasuredNodes: flow.getMeasuredNodes,
    promptGroupName: capabilities.promptGroupName,
    onGroupRejected: capabilities.onGroupRejected,
  })
  const { commands: viewCommands, ...view } = useViewCommands({
    nodes,
    edges,
    request,
    canReturn: workspace.canReturn,
    returnView: workspace.returnView,
    fitView: flow.fitView,
    zoomTo: flow.zoomTo,
  })
  const { commands: shellCommands, ...shell } = useShellCommands({
    request,
    objects: workspace.objects,
    properties: workspace.properties,
    toggleObjects: workspace.toggleObjects,
    /**
     * Close the Properties panel if open or show properties for the current graph selection.
     * @returns {void}
     */
    toggleProperties: () => {
      if (workspace.properties) {
        workspace.closeProperties()
        return
      }
      const selected = nodes.filter(node => node.selected)
      workspace.openProperties(
        selected.length === 1 && !edges.some(edge => edge.selected)
          ? (selected.at(0)?.id ?? null)
          : null,
      )
    },
    calculate: capabilities.calculate,
    isCalculating: capabilities.isCalculating,
  })
  const registry = createCommandRegistry({
    file: fileCommands,
    select: selectCommands,
    arrange: arrangeCommands,
    view: viewCommands,
    shell: shellCommands,
    add: createAddCommands(operations),
    history: createHistoryCommands({ ...history, request }),
    clipboard: createClipboardCommands({ ...capabilities.clipboard, nodes, request }),
    mutations: createCanvasMutationCommands({
      ...operations,
      ...capabilities.document,
      nodes,
      edges,
      request,
      handleAutoFillSelected: capabilities.autoFillSelected,
      resetGuard: capabilities.resetGuard,
      resetWorkspace: workspace.reset,
    }),
  })
  return { registry, file, select, arrange, view, shell }
}
