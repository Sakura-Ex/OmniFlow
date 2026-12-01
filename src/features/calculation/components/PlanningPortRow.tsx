import { t } from '@/common/i18n'
import type { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit } from '@/common/units/defaults'
import { buildUnitSuffix } from '@/features/resource-registry/registry.units'
import type { GraphPort } from '../graphPorts'
import type { Boundary, NetworkPortConfiguration } from '../networkConfig'
import { BoundaryEditor } from './BoundaryEditor'
import { PortNetworkFields } from './PortNetworkFields'
import styles from './BoundaryEditor.module.css'

/** Planning section currently presenting the port. */
export type PlanningPortView = 'boundary' | 'network' | 'optimization'

/** Present an addressed port and adapt its boundary rates to its display unit.
 * @param props - Port identity, display context and draft policy.
 * @param props.port - Resolved graph port with its declared unit expressions.
 * @param props.view - Planning section to display.
 * @param props.units - Units from the current planning baseline.
 * @param props.value - Draft policy or the implicit closed flow when absent.
 * @param props.resourceName - Resource display name for this port.
 * @param props.ownerName - Name of the node owning the port.
 * @param props.ownerPosition - One-based node order shown in the whole-document view.
 * @param props.supplyInput - Whether this recipe input accepts an explicit external supply.
 * @param props.onChange - Replace this port's draft policy.
 * @param props.onRestore - Restore the implicit port policy.
 * @returns One port row with its current editing controls.
 */
export function PlanningPortRow({
  port,
  view,
  units,
  value = { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' } },
  resourceName,
  ownerName,
  ownerPosition,
  supplyInput,
  onChange,
  onRestore,
}: {
  port: GraphPort
  view: PlanningPortView
  units: UnitSystem
  value?: NetworkPortConfiguration
  resourceName: string
  ownerName: string
  ownerPosition?: number
  supplyInput: boolean
  onChange: (value: NetworkPortConfiguration) => void
  onRestore: () => void
}) {
  const expression =
    port.port.displayUnit ?? port.port.unit ?? defaultResourceUnit(port.port.category, port.port.id)
  const unitLabel = buildUnitSuffix(expression, 'rate_per_sec', units)
  /**
   * Convert boundary quantities between internal and display rates.
   * @param boundary - Boundary policy to convert, if present.
   * @param toDisplay - True to convert internal rates to display rates, false for the reverse.
   * @returns Converted policy with the same role.
   */
  const convert = (boundary: Boundary | undefined, toDisplay: boolean): Boundary | undefined => {
    if (!boundary || boundary.kind === 'forbid_spill') return boundary
    /**
     * Apply the unit expression in the selected conversion direction.
     * @param rate - Rate in the conversion's input units.
     * @returns Rate in the conversion's output units.
     */
    const amount = (rate: number) =>
      toDisplay
        ? units.fromRate(rate, expression, 'rate_per_sec')
        : units.toRate(rate, expression, 'rate_per_sec', 1)
    return {
      ...boundary,
      capacity: boundary.capacity === null ? null : amount(boundary.capacity),
      ...(boundary.kind === 'delivery' ? { amount: amount(boundary.amount) } : {}),
    }
  }
  return (
    <section className={styles.portRow} aria-label={port.port.id + ' · ' + ownerName}>
      <div className={styles.resourceName}>
        <strong title={port.port.id}>{resourceName}</strong>
        <span>{port.direction === 'input' ? t('canvas.input_port') : t('canvas.output_port')}</span>
        {ownerPosition !== undefined && (
          <small title={port.nodeId}>
            {ownerName} · {ownerPosition}
          </small>
        )}
      </div>
      <div className={styles.portFields}>
        {view === 'network' ? (
          <PortNetworkFields
            resourceId={port.port.id}
            value={value}
            onChange={onChange}
            onRestore={onRestore}
          />
        ) : value.semantics.kind === 'flow' ? (
          <BoundaryEditor
            direction={port.direction}
            supplyInput={supplyInput}
            value={convert(value.boundary, true)}
            unitLabel={unitLabel}
            mode={view}
            onChange={boundary => onChange({ ...value, boundary: convert(boundary, false) })}
          />
        ) : (
          <span className={styles.hint}>{t('canvas.capacity_and_operating_state')}</span>
        )}
      </div>
    </section>
  )
}
