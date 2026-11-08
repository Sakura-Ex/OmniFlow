import { Controls, ControlButton, useReactFlow, useStore } from 'reactflow'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'

/** Localize v11 controls while preserving ReactFlow zoom-limit behavior.
 * @returns Canvas controls subscribed to the current viewport and UI language.
 */
export function LocalizedFlowControls() {
  const { t } = useTranslation()
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const minZoomReached = useStore(state => state.transform[2] <= state.minZoom)
  const maxZoomReached = useStore(state => state.transform[2] >= state.maxZoom)
  return (
    <Controls position="bottom-right" showZoom={false} showFitView={false} showInteractive={false}>
      <ControlButton
        className="react-flow__controls-zoomin"
        title={t('shell.zoomIn')}
        aria-label={t('shell.zoomIn')}
        disabled={maxZoomReached}
        onClick={() => {
          void zoomIn()
        }}
      >
        <Icon name="plus" />
      </ControlButton>
      <ControlButton
        className="react-flow__controls-zoomout"
        title={t('shell.zoomOut')}
        aria-label={t('shell.zoomOut')}
        disabled={minZoomReached}
        onClick={() => {
          void zoomOut()
        }}
      >
        <Icon name="minus" />
      </ControlButton>
      <ControlButton
        className="react-flow__controls-fitview"
        title={t('action.fitView')}
        aria-label={t('action.fitView')}
        onClick={() => {
          void fitView()
        }}
      >
        <Icon name="fitView" />
      </ControlButton>
    </Controls>
  )
}
