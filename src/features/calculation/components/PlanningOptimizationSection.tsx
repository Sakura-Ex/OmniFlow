import type { ReactNode } from 'react'
import { t } from '@/common/i18n'
import type { NetworkConfiguration } from '../networkConfig'
import styles from './BoundaryEditor.module.css'

/** Document-level machine objective parameters. */
export type MachineObjective = NonNullable<NetworkConfiguration['minimizeMachines']>

/** Display machine minimization and the objectives on eligible ports.
 * @param props - Optimization controls in the current planning scope.
 * @param props.documentWide - Show the machine objective for the whole document.
 * @param props.policy - Current machine minimization parameters, if enabled.
 * @param props.onToggle - Enable or clear the machine objective in the draft.
 * @param props.onEdit - Update a parameter of the current machine objective.
 * @param props.children - Visible port objective rows.
 * @returns Optimization settings for this scope.
 */
export function PlanningOptimizationSection({
  documentWide,
  policy,
  onToggle,
  onEdit,
  children,
}: {
  documentWide: boolean
  policy?: MachineObjective
  onToggle: (enabled: boolean) => void
  onEdit: (field: keyof MachineObjective, value: number) => void
  children: ReactNode
}) {
  return (
    <>
      {documentWide && (
        <section className={styles.group}>
          {' '}
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={Boolean(policy)}
              onChange={event => {
                onToggle(event.target.checked)
              }}
            />
            {t('canvas.customize_the_priority_of_minimizing_machine_operation')}
          </label>
          {policy && (
            <div className={styles.fields}>
              {(['priority', 'weight', 'scale'] as const).map(field => (
                <label key={field}>
                  {
                    {
                      priority: t('canvas.priority_lower_first'),
                      weight: t('canvas.weight'),
                      scale: t('canvas.normalization_scale'),
                    }[field]
                  }
                  <input
                    type="number"
                    value={policy[field]}
                    onChange={event => {
                      const next = Number(event.target.value)
                      onEdit(field, next)
                    }}
                  />
                </label>
              ))}
            </div>
          )}
        </section>
      )}
      {children}
    </>
  )
}
