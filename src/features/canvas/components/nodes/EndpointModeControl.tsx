import { classNames } from '@/common/components/classNames'
import { Combobox } from '@/common/components/Combobox'
import { t } from '@/common/i18n'
import type { EndpointMode } from '@/features/calculation/endpointBoundary'
import styles from './EndpointNode.module.css'

/** Choose a common boundary mode for a supply or demand node.
 * @param props - Endpoint role, aggregate policy and edit action.
 * @param props.supply - Whether the node supplies resources.
 * @param props.sharedMode - Common mode or the current mixed/advanced/unset marker.
 * @param props.hasNonFlow - Whether a capacity or state policy requires the advanced editor.
 * @param props.hasPorts - Whether the endpoint has resources to configure.
 * @param props.onChange - Commit the selected mode through the node's batch edit.
 * @returns The shared endpoint mode control.
 */
export function EndpointModeControl({
  supply,
  sharedMode,
  hasNonFlow,
  hasPorts,
  onChange,
}: {
  supply: boolean
  sharedMode: EndpointMode | 'mixed' | 'advanced' | 'unset'
  hasNonFlow: boolean
  hasPorts: boolean
  onChange: (mode: EndpointMode) => void
}) {
  return (
    <div
      className={classNames(styles.mode, 'nodrag nopan')}
      title={hasNonFlow ? t('canvas.contains_capacity_or_state_ports_use_advanced') : undefined}
    >
      <Combobox
        aria-label={supply ? t('canvas.supply_mode') : t('canvas.target_mode')}
        value={sharedMode}
        disabled={hasNonFlow || !hasPorts}
        onChange={selected => onChange(selected as EndpointMode)}
        options={[
          ...(['mixed', 'advanced', 'unset'].includes(sharedMode)
            ? [
                {
                  value: sharedMode,
                  label:
                    sharedMode === 'mixed'
                      ? t('canvas.mixed')
                      : sharedMode === 'advanced'
                        ? t('canvas.advanced_settings')
                        : t('canvas.select'),
                  disabled: true,
                },
              ]
            : []),
          ...(supply
            ? [
                { value: 'unlimited', label: t('canvas.unlimited_supply') },
                { value: 'limited', label: t('canvas.supplyCap') },
              ]
            : [
                { value: 'demand', label: t('canvas.demand_minimum') },
                { value: 'maximize', label: t('canvas.maximize_output') },
                { value: 'spill', label: t('canvas.overflow_disposal') },
                { value: 'exact', label: t('canvas.fixed_output_exact') },
                { value: 'export', label: t('canvas.receive_surplus') },
              ]),
        ]}
      />
    </div>
  )
}
