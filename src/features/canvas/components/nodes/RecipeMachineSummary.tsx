import { t } from '@/common/i18n'
import type { NodeDisplayMode } from '@/common/types/nodeDisplay'
import { formatCapEx, formatMachineExact, formatProbability } from '@/common/utils/format'
import { MachineLimit } from '../MachineLimit'
import styles from './RecipeNode.module.css'

/** Display installation, operation and utilization beside the editable machine limit.
 * @param props - Current node identity, display mode and verified machine results.
 * @param props.id - Node whose operating limit can be edited.
 * @param props.mode - Display density selected for the canvas.
 * @param props.plannedInstalled - Installed count when reported by the solver.
 * @param props.operatingEquivalent - Equivalent number of running machines.
 * @param props.utilization - Reported fraction of installed capacity in use.
 * @returns Machine summary for the selected density.
 */
export function RecipeMachineSummary({
  id,
  mode,
  plannedInstalled,
  operatingEquivalent,
  utilization,
}: {
  id: string
  mode: NodeDisplayMode
  plannedInstalled?: number
  operatingEquivalent?: number
  utilization?: number | null
}) {
  return (
    <section className={styles.machineOverview} data-density={mode}>
      <div className={styles.machineSummary}>
        <div className={styles.primaryCount}>
          <span>
            {plannedInstalled === undefined && operatingEquivalent !== undefined
              ? t('canvas.running')
              : t('recipeDisplay.installed')}
          </span>
          <strong>
            {plannedInstalled !== undefined
              ? formatCapEx(plannedInstalled)
              : operatingEquivalent !== undefined
                ? formatMachineExact(operatingEquivalent)
                : '—'}
          </strong>
          <small>{t('canvas.machines')}</small>
        </div>
        {mode !== 'compact' && (
          <div className={styles.auxiliaryCount}>
            {t('canvas.running')}{' '}
            <strong>
              {operatingEquivalent === undefined ? '—' : formatMachineExact(operatingEquivalent)}
            </strong>
            {mode === 'detailed' && (
              <span>
                {' '}
                · {t('canvas.utilization')}{' '}
                {utilization == null ? '—' : formatProbability(utilization)}
              </span>
            )}
          </div>
        )}
        <MachineLimit id={id} />
      </div>
    </section>
  )
}
