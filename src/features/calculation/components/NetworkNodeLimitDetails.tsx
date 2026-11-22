import { useTranslation } from '@/common/i18n'
import { formatMachineExact, formatProbability } from '@/common/utils/format'
import type { UnitSnapshot } from '@/common/types/units'
import type { NetworkMember, NetworkNodeLimits } from '../networkOverview'
import { networkMemberFormatters } from '../networkMemberPresentation'

/** Present configured node limits without claiming they bind the current solution.
 * @param props - One node's constraints and the inspected network's unit context.
 * @param props.limit - Validated configured limits.
 * @param props.member - A member port of this node in the current network.
 * @param props.environment - Document unit definitions.
 * @returns Machine bounds or shared splitter throughput and ratios.
 */
export function NetworkNodeLimitDetails({
  limit,
  member,
  environment,
}: {
  limit: NetworkNodeLimits
  member: NetworkMember
  environment: UnitSnapshot
}) {
  const { t } = useTranslation()
  if (limit.kind === 'machine') {
    const { installed, operatingUpper, effectiveUpper, existing } = limit.values
    /**
     * Format an exact machine bound or label it unlimited.
     * @param value - Machine count bound, or null for unlimited operation.
     * @returns Formatted bound or the localized unlimited label.
     */
    const bound = (value: number | null) =>
      value === null ? t('canvas.unlimited') : formatMachineExact(value)
    return (
      <dl>
        <dt>{t('network.fixedInstalled')}</dt>
        <dd>{installed === null ? t('network.notFixed') : formatMachineExact(installed)}</dd>
        <dt>{t('network.operatingUpper')}</dt>
        <dd>{bound(operatingUpper)}</dd>
        <dt>{t('network.effectiveUpper')}</dt>
        <dd>{bound(effectiveUpper)}</dd>
        {existing !== undefined && (
          <>
            <dt>{t('canvas.existing_equipment')}</dt>
            <dd>{formatMachineExact(existing)}</dd>
          </>
        )}
      </dl>
    )
  }
  let capacity: string
  try {
    capacity =
      limit.capacity === null
        ? t('canvas.unlimited')
        : networkMemberFormatters(member, environment).flow(limit.capacity)
  } catch {
    capacity = t('network.invalidUnits')
  }
  return (
    <>
      <p>{t('network.splitterCapacity', { value: capacity })}</p>
      <p>{t('network.sharedSplit')}</p>
      <ul>
        {limit.branches.map(branch => (
          <li key={branch.portId}>
            {branch.portId} · {formatProbability(branch.ratio)}
          </li>
        ))}
      </ul>
    </>
  )
}
