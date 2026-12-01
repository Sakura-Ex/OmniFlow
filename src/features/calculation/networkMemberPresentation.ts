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
  const units = UnitSystem.from(environment)
  const expression =
    member.port.displayUnit ??
    member.port.unit ??
    defaultResourceUnit(member.port.category, member.port.id)
  const unit = units.expression(expression).toString()
  const declared = member.port.unit ?? defaultResourceUnit(member.port.category, member.port.id)
  /**
   * Resolve the expression under the member's flow or quantity semantics.
   * @param value - Unit expression configured or derived for the resource.
   * @returns Resolved unit corresponding to the member semantics.
   */
  const asUnit = (value: typeof expression) =>
    member.policy.semantics.kind === 'flow'
      ? units.rateQuantity(1, value, 'rate_per_sec', 1).unit
      : units.expression(value)
  asUnit(expression).conversionScale(asUnit(declared))
  const quantityScale = units.registry.normalize(expression).scale
  const rateScale = units.toRate(1, expression, 'rate_per_sec', 1)
  const suffix = units.isNativeRate(expression) ? '' : '/s'
  return {
    /**
     * Format an internal flow in the selected display unit.
     * @param value - Internal canonical rate per second.
     * @returns Formatted rate with unit and time suffix.
     */
    flow: (value: number) => `${formatOpExRate(value / rateScale)} ${unit}${suffix}`,
    /**
     * Format an internal quantity in the selected display unit.
     * @param value - Amount in canonical resource units.
     * @returns Formatted quantity with its display unit.
     */
    quantity: (value: number) => `${formatOpExRate(value / quantityScale)} ${unit}`,
  }
}
