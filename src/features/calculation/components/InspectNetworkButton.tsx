import { useTranslation } from '@/common/i18n'
import { useNetworkInspector } from '../contexts/NetworkInspectorContext'

/** Open the network for one persistent port from a node detail view.
 * @param props - Stable port address.
 * @param props.nodeId - Owning canvas node.
 * @param props.portId - Persistent final port identity.
 * @returns A detail action when the application provides inspection.
 */
export function InspectNetworkButton({ nodeId, portId }: { nodeId: string; portId: string }) {
  const open = useNetworkInspector(),
    { t } = useTranslation()
  if (!open) return null
  return (
    <button
      type="button"
      className="nodrag nopan"
      onClick={event => {
        event.stopPropagation()
        event.currentTarget.closest('dialog')?.close()
        open(nodeId, portId)
      }}
    >
      {t('network.inspect')}
    </button>
  )
}
