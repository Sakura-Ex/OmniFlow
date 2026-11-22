import { InspectNetworkButton } from '@/features/calculation/components/InspectNetworkButton'
import { Icon } from '@/common/components/Icon'
import { classNames } from '@/common/components/classNames'
import { t, useTranslation } from '@/common/i18n'
import type {
  EndpointPort,
  EndpointRole,
  SourceNodeData,
  TargetNodeData,
} from '@/common/types/recipe'
import type { ResourceEntry } from '@/common/types/registry'
import { defaultResourceUnit } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { formatOpExRate } from '@/common/utils/format'
import { portKey } from '@/common/utils/portAddress'
import { portIdentity } from '@/common/utils/ports'
import { buildResourceId } from '@/common/utils/resourceId'
import { useEndpointEditor } from '@/features/canvas/contexts/EndpointEditorContext'
import { usePlanningEditor } from '@/features/calculation/contexts/PlanningEditorContext'
import type { NetworkPortConfiguration } from '@/features/calculation/networkConfig'
import { buildUnitSuffix } from '@/features/resource-registry/registry.units'
import { NodeDetails } from './nodes/NodePresentation'
import { PortPolicyBadge } from './nodes/PortPolicyBadge'
import styles from './EndpointNode.module.css'

/** Header entry points and the temporary per-port detail dialog owned by one endpoint.
 * @param props - Endpoint identity, ports and authoritative display context.
 * @param props.id - Persistent node identity.
 * @param props.role - Supply or demand role.
 * @param props.data - Resource ports and current verified results.
 * @param props.ports - Grouped endpoint ports rendered by the card.
 * @param props.policies - Live network configuration port policies.
 * @param props.units - Active unit environment for display conversion.
 * @param props.entries - Registered resource display names.
 * @returns Resource editing, planning settings and per-port details.
 */
export function EndpointNodeDetails({
  id,
  role,
  data,
  ports,
  policies,
  units,
  entries,
}: {
  id: string
  role: EndpointRole
  data: SourceNodeData | TargetNodeData
  ports: EndpointPort[]
  policies: Record<string, NetworkPortConfiguration>
  units: UnitSystem
  entries: Record<string, ResourceEntry>
}) {
  useTranslation()
  const supply = role === 'source'
  const { onEdit } = useEndpointEditor()
  const openPlanning = usePlanningEditor()
  return (
    <>
      <button
        className={classNames(styles.iconButton, 'nodrag nopan')}
        onClick={() => onEdit(id, role, data)}
        title={t('canvas.edit_resources')}
        aria-label={t('canvas.edit_resources')}
      >
        <Icon name="settings" size={15} />
      </button>
      <button
        className={classNames(styles.iconButton, 'nodrag nopan')}
        onClick={() => openPlanning(id)}
        title={supply ? t('canvas.supply_settings') : t('canvas.demand_settings')}
        aria-label={supply ? t('canvas.supply_settings') : t('canvas.demand_settings')}
      >
        <Icon name="boundary" size={16} />
      </button>
      <NodeDetails title={supply ? t('canvas.source') : t('canvas.target')}>
        {ports.map(port => {
          const portId = portIdentity(port)
          const policy = policies[portKey(id, portId)]
          const expression =
            port.displayUnit ?? port.unit ?? defaultResourceUnit(port.category, port.id)
          const flow = (policy?.semantics.kind ?? 'flow') === 'flow'
          const suffix = buildUnitSuffix(expression, flow ? 'rate_per_sec' : undefined, units)
          const quantityUnit = units.expression(expression).toString()
          const name = entries[buildResourceId(port.category, port.id)]?.displayName || port.id
          return (
            <section key={portId}>
              <h3>{name}</h3>
              <dl>
                <dt>{t('canvas.resource_id')}</dt>
                <dd>
                  {port.category} / {port.id}
                </dd>
                <dt>{t('canvas.actualPrefix')}</dt>
                <dd>
                  {data.actual_amounts?.[portId] === undefined
                    ? '—'
                    : formatOpExRate(
                        flow
                          ? units.fromRate(data.actual_amounts[portId], expression, 'rate_per_sec')
                          : data.actual_amounts[portId] /
                              units.registry.normalize(expression).scale,
                      )}{' '}
                  {suffix}
                </dd>
                <dt>{t('canvas.portIdentity')}</dt>
                <dd>{portId}</dd>
                <dt>{t('canvas.routingIdentity')}</dt>
                <dd>
                  {port.routing_mode ?? 'wired'}
                  {port.routing_mode === 'global'
                    ? ` · ${policy?.scopeId ?? 'document'} / ${policy?.busId ?? 'default'}`
                    : ''}
                </dd>
                <dt>{t('canvas.boundaryPolicy')}</dt>
                <dd>
                  <PortPolicyBadge
                    policy={policy}
                    formatAmount={amount =>
                      `${formatOpExRate(units.fromRate(amount, expression, 'rate_per_sec'))} ${suffix}`
                    }
                    formatQuantity={amount =>
                      `${formatOpExRate(amount / units.registry.normalize(expression).scale)} ${quantityUnit}`
                    }
                  />
                </dd>
              </dl>
              <InspectNetworkButton nodeId={id} portId={portId} />
            </section>
          )
        })}
      </NodeDetails>
    </>
  )
}
