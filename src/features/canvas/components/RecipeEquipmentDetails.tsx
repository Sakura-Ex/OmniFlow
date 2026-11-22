import { t } from '@/common/i18n'
import type { CalculationNodeResult } from '@/common/types/api'
import { formatCapEx, formatMachineExact, formatProbability } from '@/common/utils/format'
import styles from './RecipeNode.module.css'

/** Show the recipe cycle and verified machine counts in the node details dialog.
 * @param props - Recipe duration and machine planning results.
 * @param props.durationSeconds - Cycle duration after applying recipe modifiers.
 * @param props.result - Verified quantities for this node.
 * @returns Cycle, utilization and installation details.
 */
export function RecipeEquipmentDetails({
  durationSeconds,
  result,
}: {
  durationSeconds: number
  result: CalculationNodeResult
}) {
  return (
    <>
      <p>{t('recipeDisplay.cycle', { value: formatMachineExact(durationSeconds) })}</p>
      <p>
        {t('canvas.running_machines_installed_machines_utilization', {
          p0:
            result.operating_equivalent === undefined
              ? '—'
              : formatMachineExact(result.operating_equivalent),
          p1: result.planned_installed === undefined ? '—' : formatCapEx(result.planned_installed),
          p2: result.utilization == null ? '—' : formatProbability(result.utilization),
        })}
      </p>
      <dl className={styles.equipment}>
        <div>
          <dt>{t('canvas.recommended_installation')}</dt>
          <dd>{result.recommended_installed ?? '—'}</dd>
        </div>
        <div>
          <dt>{t('canvas.existing_equipment')}</dt>
          <dd>{result.existing_installed ?? t('canvas.unconfirmed')}</dd>
        </div>
        <div>
          <dt>{t('canvas.additional_equipment')}</dt>
          <dd>{result.additional_installed ?? t('canvas.unconfirmed')}</dd>
        </div>
      </dl>
    </>
  )
}
