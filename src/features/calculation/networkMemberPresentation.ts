import { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit } from '@/common/units/defaults'
import type { UnitSnapshot } from '@/common/types/units'
import { formatOpExRate } from '@/common/utils/format'
import type { NetworkMember } from './networkOverview'

/** Format canonical boundary values in the selected port's explicit display unit.
 * @param member - Confirmed port and its mathematical semantics.
 * @param environment - Current document unit definitions.
 * @returns Formatters for flow rates and non-flow quantities, with unknown values explicit.
 */
export function networkMemberFormatters(member: NetworkMember, environment: UnitSnapshot) {
  const units = new UnitSystem(environment)
  const expression =
    member.port.displayUnit ??
    member.port.unit ??
    defaultResourceUnit(member.port.category, member.port.id)
  const unit = units.expression(expression).toString()
  const declared = member.port.unit ?? defaultResourceUnit(member.port.category, member.port.id)
  const asUnit = (value: typeof expression) =>
    member.policy.semantics.kind === 'flow'
      ? units.rateQuantity(1, value, 'rate_per_sec', 1).unit
      : units.expression(value)
  asUnit(expression).conversionScale(asUnit(declared))
  const quantityScale = units.registry.normalize(expression).scale
  const rateScale = units.toRate(1, expression, 'rate_per_sec', 1)
  const suffix = units.isNativeRate(expression) ? '' : '/s'
  return {
    flow: (value: number) => `${formatOpExRate(value / rateScale)} ${unit}${suffix}`,
    quantity: (value: number) => `${formatOpExRate(value / quantityScale)} ${unit}`,
  }
}
