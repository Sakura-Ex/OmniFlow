import { useNodes, useViewport } from 'reactflow'
import { useTranslation } from '@/common/i18n'
import type { NodeGroup } from '../nodeGroups'
import { groupFrames, GROUP_FRAME_TITLE_HEIGHT } from '../groupFrames'
import { classNames } from '@/common/components/classNames'
import styles from './GroupFrames.module.css'

/** Display real group membership behind the graph without adding interactive graph objects.
 * @param props - Current document groups; geometry comes from ReactFlow measurements.
 * @param props.groups - Group names and explicit member IDs.
 * @returns A noninteractive layer using the same viewport transform as the graph.
 */
export function GroupFrames({ groups }: { groups: readonly NodeGroup[] }) {
  const nodes = useNodes()
  const { x, y, zoom } = useViewport()
  const { t } = useTranslation()
  const frames = groupFrames(groups, nodes)
  return (
    <div className={styles.layer}>
      <div
        className={styles.viewport}
        style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})` }}
      >
        {frames.map(frame => {
          const count = t('workspace.groupFrameCount', { count: frame.nodeIds.length })
          const selection = frame.selected
            ? t('workspace.groupFrameSelected')
            : frame.partiallySelected
              ? t('workspace.groupFramePartial')
              : ''
          return (
            <div
              key={frame.id}
              data-group-id={frame.id}
              role="group"
              aria-label={[frame.name, count, selection].filter(Boolean).join(' · ')}
              className={classNames(
                styles.frame,
                frame.selected ? styles.selected : frame.partiallySelected && styles.partial,
              )}
              style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}
            >
              <div className={styles.title} style={{ height: GROUP_FRAME_TITLE_HEIGHT }}>
                <strong>{frame.name}</strong>
                <span>
                  {count}
                  {selection && ` · ${selection}`}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
