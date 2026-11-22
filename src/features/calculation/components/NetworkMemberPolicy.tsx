import { useTranslation } from '@/common/i18n'
import type { UnitSnapshot } from '@/common/types/units'
import type { NetworkMember } from '../networkOverview'
import { networkMemberFormatters } from '../networkMemberPresentation'

/** Show each declared boundary with units, independent of solved throughput.
 * @param props - Confirmed member and current units.
 * @param props.member - Port with explicit mathematical semantics and boundary.
 * @param props.environment - Document unit environment.
 * @returns Readable assumptions, including zero and unbounded values.
 */
export function NetworkMemberPolicy({
  member,
  environment,
}: {
  member: NetworkMember
  environment: UnitSnapshot
}) {
  const { t } = useTranslation()
  let format: ReturnType<typeof networkMemberFormatters>
  try {
    format = networkMemberFormatters(member, environment)
  } catch {
    return <p>{t('network.invalidUnits')}</p>
  }
  const semantics = member.policy.semantics,
    boundary = member.policy.boundary
  /**
   * Format a finite flow or label an unbounded amount.
   * @param value - Internal flow rate, or null for an unbounded amount.
   * @returns Localized numeric display or the unlimited label.
   */
  const amount = (value: number | null) =>
    value === null ? t('canvas.unlimited') : format.flow(value)
  const objective =
    boundary &&
    (boundary.kind === 'delivery'
      ? boundary.objective
      : boundary.kind === 'source' || boundary.kind === 'spill'
        ? boundary.cost
        : undefined)
  return (
    <div>
      {semantics.kind === 'capacity' && (
        <p>{t('recipeDisplay.capacity', { value: format.quantity(semantics.available) })}</p>
      )}
      {semantics.kind === 'state' && (
        <p>
          {t('recipeDisplay.state', { value: format.quantity(semantics.actual) })}
          {semantics.minimum !== undefined && ` · ≥ ${format.quantity(semantics.minimum)}`}
          {semantics.maximum !== undefined && ` · ≤ ${format.quantity(semantics.maximum)}`}
        </p>
      )}
      {!boundary ? (
        <p>{t('network.noBoundary')}</p>
      ) : boundary.kind === 'forbid_spill' ? (
        <p>{t('recipeDisplay.closed')}</p>
      ) : boundary.kind === 'source' || boundary.kind === 'spill' ? (
        <p>
          {t(boundary.kind === 'source' ? 'recipeDisplay.supply' : 'recipeDisplay.spill', {
            value: amount(boundary.capacity),
          })}
        </p>
      ) : (
        <>
          <p>
            {t(
              boundary.mode === 'at_least'
                ? 'canvas.demand_minimum'
                : boundary.mode === 'exact'
                  ? 'canvas.fixed_output_exact'
                  : boundary.mode === 'maximize'
                    ? 'canvas.maximize_output'
                    : 'canvas.receive_surplus',
            )}
            {(boundary.mode === 'at_least' || boundary.mode === 'exact') &&
              ` · ${format.flow(boundary.amount)}`}
          </p>
          <p>{t('network.deliveryCapacity', { value: amount(boundary.capacity) })}</p>
        </>
      )}
      {objective && (
        <details>
          <summary>{t('network.objective')}</summary>
          <p>
            {t('network.objectiveValues', {
              priority: objective.priority,
              weight: objective.weight,
              scale: objective.scale,
            })}
          </p>
          {objective.ratioGroup && objective.ratio !== undefined && (
            <p>{t('network.ratio', { group: objective.ratioGroup, ratio: objective.ratio })}</p>
          )}
        </details>
      )}
    </div>
  )
}
