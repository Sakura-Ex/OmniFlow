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
  setNodes: (nodes: GraphNode[]) => void
  setEdges: (edges: Edge[]) => void
  request: RequestDocumentEdit
  resetGuard: () => void
  operations: Parameters<typeof createAddCommands>[0] &
    Pick<
      Parameters<typeof createCanvasMutationCommands>[0],
      | 'handleDeleteSelected'
      | 'handleDeleteSelectedNodes'
      | 'handleDeleteSelectedEdges'
      | 'handleClear'
    > &
    Pick<Parameters<typeof useSelectCommands>[0], 'handleSelectAll' | 'handleClearSelection'>
  autoFillSelected: () => void
  history: Omit<Parameters<typeof createHistoryCommands>[0], 'request'> & {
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
    getViewport: () => Viewport
    getMeasuredNodes: () => Node[] | undefined
    fitView: (options: FitViewOptions) => void
    zoomTo: (zoom: number) => void
  }
  promptGroupName: (initialName: string) => string | null
  onGroupRejected: Parameters<typeof useArrangeCommands>[0]['onGroupRejected']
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
    handleInvertSelection: () => {
      capabilities.setNodes(nodes.map(node => ({ ...node, selected: !node.selected })))
      capabilities.setEdges(edges.map(edge => ({ ...edge, selected: !edge.selected })))
    },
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
    toggleProperties: () =>
      workspace.properties
        ? workspace.closeProperties()
        : workspace.openProperties(
            nodes.filter(node => node.selected).length === 1 && !edges.some(edge => edge.selected)
              ? nodes.find(node => node.selected)!.id
              : null,
          ),
    calculate: capabilities.calculate,
    isCalculating: capabilities.isCalculating,
  })
  const bindings = {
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
  }
  const registry = createCommandRegistry(bindings)
  // Old menu callers use these same objects until their step-5 API migration.
  return { registry, file, select, arrange, view, shell, bindings }
}
