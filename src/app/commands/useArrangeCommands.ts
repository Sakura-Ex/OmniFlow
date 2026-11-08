import { useState } from 'react'
import type { Node } from 'reactflow'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { arrangeNodes, type LayoutFailure, type LayoutResult } from '@/features/canvas/manualLayout'
import type { GraphNode } from '@/common/types/graphNode'
import { arrangeProduction } from '@/features/canvas/productionLayout'
import { createGroupActions } from '../workspace/groupActions'
import {
  createArrangeCommands,
  selectedArrangeGroup,
  type MenuGroupAction,
} from './arrangeCommands'

/** Layout state and orchestration own authorization; group requests retain their shared owner. */
type ArrangeActions = Pick<Parameters<typeof createArrangeCommands>[0], 'nodes' | 'groups'> & {
  request: RequestDocumentEdit
  commitEdit: (action: () => void) => void
  getDocumentIdentity: () => unknown
  getMeasuredNodes: () => Node[] | undefined
  promptGroupName: (initialName: string) => string | null
  onGroupRejected: Parameters<typeof createGroupActions>[0]['onRejected']
}

/** Own Arrange feedback, authorized live layout reads and captured menu group requests.
 * @param actions - Application history, draft arbitration and external UI effects.
 * @returns Menu bindings, layout feedback and the shared sidebar group request.
 */
export function useArrangeCommands(actions: ArrangeActions) {
  const [layoutFailure, setLayoutFailure] = useState<LayoutFailure | null>(null)
  const setNodes = useCanvasStore(state => state.setNodes)
  const requestGroup = createGroupActions({
    request: actions.request,
    getDocumentIdentity: actions.getDocumentIdentity,
    commit: actions.commitEdit,
    onRejected: actions.onGroupRejected,
  })
  const applyLayout = (result: LayoutResult<GraphNode>) => {
    if (!result.ok) {
      setLayoutFailure(result.reason)
      return
    }
    setLayoutFailure(null)
    actions.commitEdit(() => setNodes(result.nodes))
  }
  const onGroup = (action: MenuGroupAction) => {
    const canvas = useCanvasStore.getState()
    const group = selectedArrangeGroup(canvas.nodes, canvas.groups)
    if (action === 'create') {
      if (!canvas.nodes.some(node => node.selected)) return
      requestGroup(
        { kind: action, name: '' },
        { selectionSensitive: true, resolveName: () => actions.promptGroupName('') },
      )
    } else if (group) {
      requestGroup(
        action === 'rename'
          ? { kind: action, groupId: group.id, name: '' }
          : { kind: action, groupId: group.id },
        {
          selectionSensitive: true,
          resolveName: action === 'rename' ? () => actions.promptGroupName(group.name) : undefined,
        },
      )
    }
  }
  return {
    commands: createArrangeCommands({
      nodes: actions.nodes,
      groups: actions.groups,
      onManualLayout: action => {
        actions.request(() => {
          applyLayout(arrangeNodes(useCanvasStore.getState().nodes, action))
        })
      },
      onProductionLayout: (direction, byGroup = false) => {
        actions.request(() => {
          const canvas = useCanvasStore.getState()
          applyLayout(
            arrangeProduction(canvas.nodes, canvas.edges, actions.getMeasuredNodes(), {
              direction,
              ...(byGroup && { groups: canvas.groups }),
            }),
          )
        })
      },
      onGroup,
    }),
    layoutFailure,
    clearLayoutFailure: () => setLayoutFailure(null),
    requestGroup,
  }
}
