import { Combobox } from '@/common/components/Combobox'
import { t } from '@/common/i18n'
import type { NetworkPortConfiguration } from '../networkConfig'
import styles from './BoundaryEditor.module.css'

/** Edit how one port participates in the network.
 * @param props - Current port policy and draft update callbacks.
 * @param props.resourceId - Resource identifier shown in the purpose selector's accessible name.
 * @param props.value - Draft policy for the addressed port.
 * @param props.onChange - Replace the port's draft policy.
 * @param props.onRestore - Remove the explicit policy from the draft.
 * @returns Semantics, scope and bus controls for this port.
 */
export function PortNetworkFields({
  resourceId,
  value,
  onChange,
  onRestore,
}: {
  resourceId: string
  value: NetworkPortConfiguration
  onChange: (value: NetworkPortConfiguration) => void
  onRestore: () => void
}) {
  const { semantics } = value
  return (
    <>
      {' '}
      <div className={styles.fields}>
        <label>
          {t('canvas.resource_purpose')}
          <Combobox
            aria-label={t('canvas.resourcePurposeForPort', { p0: resourceId })}
            value={semantics.kind}
            onChange={selected =>
              onChange({
                ...value,
                boundary: undefined,
                semantics:
                  selected === 'capacity'
                    ? { kind: 'capacity', available: 0 }
                    : selected === 'state'
                      ? { kind: 'state', actual: 0 }
                      : { kind: 'flow' },
              })
            }
            options={[
              { value: 'flow', label: t('canvas.flow_conserved') },
              { value: 'capacity', label: t('canvas.shared_capacity') },
              { value: 'state', label: t('canvas.fixed_operating_state') },
            ]}
          />
        </label>
        {semantics.kind === 'capacity' && (
          <label>
            {t('canvas.available_capacity_standard_units')}
            <input
              type="number"
              min="0"
              step="any"
              value={semantics.available}
              onChange={event =>
                onChange({
                  ...value,
                  semantics: { kind: 'capacity', available: Number(event.target.value) },
                })
              }
            />
          </label>
        )}
        {semantics.kind === 'state' &&
          (['actual', 'minimum', 'maximum'] as const).map(field => (
            <label key={field}>
              {
                {
                  actual: t('canvas.actual_operating_state'),
                  minimum: t('canvas.minimum_requirement'),
                  maximum: t('canvas.maximum_requirement'),
                }[field]
              }
              <input
                type="number"
                step="any"
                value={semantics[field] ?? ''}
                onChange={event =>
                  onChange({
                    ...value,
                    semantics: {
                      ...semantics,
                      [field]:
                        event.target.value === '' && field !== 'actual'
                          ? undefined
                          : Number(event.target.value),
                    },
                  })
                }
              />
            </label>
          ))}
        <label>
          {t('canvas.global_scope')}
          <input
            value={value.scopeId}
            onChange={event => onChange({ ...value, scopeId: event.target.value })}
          />
        </label>
        <label>
          {t('canvas.global_bus')}
          <input
            value={value.busId}
            onChange={event => onChange({ ...value, busId: event.target.value })}
          />
        </label>
      </div>
      <button className={styles.subtle} onClick={onRestore}>
        {t('canvas.restore_closed_port')}
      </button>
    </>
  )
}
