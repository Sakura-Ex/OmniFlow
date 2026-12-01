import { t } from '@/common/i18n'
import type { NetworkConfiguration } from '../networkConfig'
import styles from './BoundaryEditor.module.css'

/** Installation and operation constraints stored for one recipe node. */
type MachinePolicy = NetworkConfiguration['machines'][string]

/** Edit installation, inventory and operating bounds for one recipe node.
 * @param props - Machine identity, heading and current draft bounds.
 * @param props.nodeId - Persistent recipe node identity.
 * @param props.title - Heading for the current editor scope.
 * @param props.position - One-based document position in the whole-network view.
 * @param props.value - The current explicit machine policy, when present.
 * @param props.onChange - Update the edited fields in the planning draft.
 * @returns A labelled group of machine planning inputs.
 */
export function PlanningMachineSection({
  nodeId,
  title,
  position,
  value,
  onChange,
}: {
  nodeId: string
  title: string
  position?: number
  value?: MachinePolicy
  onChange: (changes: Partial<MachinePolicy>) => void
}) {
  return (
    <section className={styles.machine}>
      <h4 title={nodeId}>
        {title}
        {position !== undefined && <small> · {position}</small>}
      </h4>
      <div className={styles.machineFields}>
        {(['installed', 'existing', 'operatingUpper'] as const).map(field => (
          <label key={field}>
            {field === 'installed'
              ? t('canvas.planned_installation')
              : field === 'existing'
                ? t('canvas.existing_machines')
                : t('canvas.operating_limit')}
            <input
              type="number"
              min="0"
              step={field === 'operatingUpper' ? 'any' : '1'}
              placeholder={
                field === 'installed'
                  ? t('canvas.automatic_recommendation')
                  : field === 'existing'
                    ? t('canvas.not_registered')
                    : t('canvas.noLimit')
              }
              value={value?.[field] ?? ''}
              onChange={event => {
                const next = event.target.value
                onChange({
                  [field]: next === '' ? (field === 'existing' ? undefined : null) : Number(next),
                })
              }}
            />
          </label>
        ))}
      </div>
    </section>
  )
}
