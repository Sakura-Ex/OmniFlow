import type { Edge } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import { useTranslation } from '@/common/i18n'
import styles from './Workspace.module.css'

/** Display an edge's endpoints and handles in the property panel.
 * @param props - Accepted edge and the current graph's node labels.
 * @param props.edge - Edge whose properties are open.
 * @param props.nodes - Current graph nodes.
 * @param props.nodeName - Resolve the display label used by the property panel.
 * @returns Endpoint details with IDs for missing or ambiguous names.
 */
export function PropertyEdgeOverview({
  edge,
  nodes,
  nodeName,
}: {
  edge: Edge
  nodes: GraphNode[]
  nodeName: (node: GraphNode) => string
}) {
  const { t } = useTranslation()
  return (
    <dl className={styles.selectionOverview}>
      {(['source', 'target'] as const).map(side => {
        const connected = nodes.find(item => item.id === edge[side])
        const handle = side === 'source' ? edge.sourceHandle : edge.targetHandle
        return (
          <div key={side}>
            <dt>{t(side === 'source' ? 'workspace.source' : 'workspace.target')}</dt>
            <dd>
              <span>{connected ? nodeName(connected) : edge[side]}</span>
              <small>
                {edge[side]}
                {handle ? ` / ${handle}` : ''}
              </small>
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
