import { useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import { formatSimpleRate } from '@/common/utils/rateFormat'
import { parseResourceId } from '@/common/utils/resourceId'
import type { CalculateResponse } from '@/common/types/api'
import type { ResultEvidence } from '../resultEvidence'
import { internalResultResources, resultQuantity } from '../resultSummary'
import { machineResultList, resourceResultList } from '../resultLists'
import { ResultResourceRow } from './ResultResourceRow'
import styles from './SystemHUD.module.css'

/** Session-only controls; owned above the collapsible detail panel. */
export type ResultListView = {
  resourceQuery: string
  categoryId: string
  resourceSort: 'name' | 'quantity'
  machineQuery: string
  machineSort: 'name' | 'planned'
}

/** Keep each result category expandable without creating a second floating result entry.
 * @param props - Verified result and its immutable display evidence.
 * @param props.result - Accepted values; never the current edited model.
 * @param props.evidence - Labels and units captured with the result.
 * @param props.view - Resource and equipment list controls retained by the summary.
 * @param props.onViewChange - Update session-only controls without editing the model.
 * @returns Detailed supply, delivery, disposal, installation and network evidence.
 */
export function SystemHUD({
  result,
  evidence,
  view,
  onViewChange,
}: {
  result: CalculateResponse
  evidence: ResultEvidence
  view: ResultListView
  onViewChange: (view: ResultListView) => void
}) {
  const { t, locale } = useTranslation()
  const internal = internalResultResources(result)
  const machines = machineResultList(result, evidence, {
    query: view.machineQuery,
    sort: view.machineSort,
    locale,
  })
  const categoryIds = [
    ...new Set(
      [result.system_outputs, result.system_inputs, result.system_spills, result.bom]
        .flatMap(values => Object.keys(values ?? {}))
        .map(id => parseResourceId(id).category),
    ),
  ].sort()
  if (view.categoryId && !categoryIds.includes(view.categoryId)) categoryIds.push(view.categoryId)
  /**
   * Merge the display change into the current HUD preferences.
   * @param patch - Partial view preferences from a HUD control.
   * @returns No value.
   */
  const update = (patch: Partial<ResultListView>) => onViewChange({ ...view, ...patch })
  const resourceSections = (
    [
      { key: 'shell.delivery', values: result.system_outputs, kind: 'flow' },
      { key: 'shell.supply', values: result.system_inputs, kind: 'flow' },
      { key: 'shell.spill', values: result.system_spills, kind: 'flow' },
      { key: 'shell.bom', values: result.bom, kind: 'occupancy' },
    ] as const
  ).map(section => ({
    ...section,
    list: resourceResultList(section.values, evidence, {
      kind: section.kind,
      query: view.resourceQuery,
      categoryId: view.categoryId,
      sort: view.resourceSort,
      locale,
    }),
  }))
  /**
   * Format a finite nonnegative rate for display.
   * @param value - Internal canonical rate to format, if present.
   * @returns Formatted rate or a placeholder for unavailable or invalid input.
   */
  const number = (value: number | null | undefined) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? formatSimpleRate(value)
      : '—'
  return (
    <div className={styles.resultBody}>
      <section aria-label={t('summary.resourceDetails')}>
        <h3 className={styles.listHeading}>{t('summary.resourceDetails')}</h3>
        <div className={styles.filters}>
          <input
            className={styles.control}
            aria-label={t('summary.resourceSearch')}
            placeholder={t('summary.resourceSearch')}
            value={view.resourceQuery}
            onChange={event => update({ resourceQuery: event.target.value })}
          />
          <select
            className={styles.control}
            aria-label={t('summary.category')}
            value={view.categoryId}
            onChange={event => update({ categoryId: event.target.value })}
          >
            <option value="">{t('summary.allCategories')}</option>
            {categoryIds.map(id => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <select
            className={styles.control}
            aria-label={t('summary.resourceSort')}
            value={view.resourceSort}
            onChange={event =>
              update({ resourceSort: event.target.value as ResultListView['resourceSort'] })
            }
          >
            <option value="name">{t('summary.sortName')}</option>
            <option value="quantity">{t('summary.sortQuantity')}</option>
          </select>
          <button
            className={styles.clearButton}
            disabled={!view.resourceQuery && !view.categoryId}
            onClick={() => update({ resourceQuery: '', categoryId: '' })}
          >
            {t('summary.clearFilters')}
          </button>
        </div>
        {resourceSections.map(({ key, kind, list }) => (
          <details
            className={styles.section}
            key={key}
            open={key === 'shell.delivery' ? true : undefined}
          >
            <summary>
              {t(key)}
              <small className={styles.count}>
                {t('summary.matches', { matched: list.matched, total: list.total })}
              </small>
              <Icon name="chevronRight" size={14} />
            </summary>
            <div className={styles.rows}>
              {list.groups.map((group, index) => (
                <div className={styles.rows} key={group.dimensionKey ?? `unknown:${index}`}>
                  {view.resourceSort === 'quantity' && group.rows.length > 0 && (
                    <p className={styles.dimension}>
                      {group.unit === null
                        ? t('summary.incomparable')
                        : t('summary.comparableUnit', { unit: group.unit })}
                    </p>
                  )}
                  {group.rows.map(({ resourceId, amount }) => (
                    <ResultResourceRow
                      key={resourceId}
                      resourceId={resourceId}
                      amount={amount}
                      evidence={evidence}
                      kind={kind}
                    />
                  ))}
                </div>
              ))}
              {!list.total ? (
                <p className={styles.empty}>
                  {t(kind === 'occupancy' ? 'shell.noBom' : 'shell.noExchange')}
                </p>
              ) : (
                !list.matched && <p className={styles.empty}>{t('summary.noMatches')}</p>
              )}
            </div>
          </details>
        ))}
      </section>
      <section aria-label={t('summary.machineDetails')}>
        <h3 className={styles.listHeading}>{t('summary.machineDetails')}</h3>
        <div className={styles.filters}>
          <input
            className={styles.control}
            aria-label={t('summary.machineSearch')}
            placeholder={t('summary.machineSearch')}
            value={view.machineQuery}
            onChange={event => update({ machineQuery: event.target.value })}
          />
          <select
            className={styles.control}
            aria-label={t('summary.machineSort')}
            value={view.machineSort}
            onChange={event =>
              update({ machineSort: event.target.value as ResultListView['machineSort'] })
            }
          >
            <option value="name">{t('summary.sortName')}</option>
            <option value="planned">{t('summary.sortPlanned')}</option>
          </select>
          <button
            className={styles.clearButton}
            disabled={!view.machineQuery}
            onClick={() => update({ machineQuery: '' })}
          >
            {t('summary.clearFilters')}
          </button>
        </div>
        <details className={styles.section} open>
          <summary>
            {t('summary.machines')}
            <small className={styles.count}>
              {t('summary.matches', { matched: machines.matched, total: machines.total })}
            </small>
            <Icon name="chevronRight" size={14} />
          </summary>
          {!machines.total ? (
            <p className={styles.empty}>{t('summary.noMachines')}</p>
          ) : !machines.matched ? (
            <p className={styles.empty}>{t('summary.noMatches')}</p>
          ) : (
            <div className={styles.machineList}>
              {machines.rows.map(({ id, node, name, system }) => (
                <section className={styles.machine} key={id}>
                  <strong title={id}>
                    {name}
                    <small>{system}</small>
                  </strong>
                  <dl>
                    <div>
                      <dt>{t('summary.machines')}</dt>
                      <dd>{number(node.planned_installed)}</dd>
                    </div>
                    <div>
                      <dt>{t('summary.operation')}</dt>
                      <dd>{number(node.operating_equivalent)}</dd>
                    </div>
                    <div>
                      <dt>{t('canvas.existing_equipment')}</dt>
                      <dd>{number(node.existing_installed)}</dd>
                    </div>
                    <div>
                      <dt>{t('canvas.additional_equipment')}</dt>
                      <dd>{number(node.additional_installed)}</dd>
                    </div>
                  </dl>
                </section>
              ))}
            </div>
          )}
        </details>
      </section>
      <details className={styles.section}>
        <summary>
          {t('shell.networks')}
          <Icon name="chevronRight" size={14} />
        </summary>
        {(result.net_summaries ?? []).map((net, index) => (
          <section className={styles.net} key={net.id}>
            <strong>
              {t('shell.network')} {index + 1} ·{' '}
              {evidence.resources[net.resourceId]?.name || parseResourceId(net.resourceId).id}
            </strong>
            {(evidence.netKinds[net.id] ?? 'flow') === 'flow' ? (
              <dl>
                {(
                  [
                    ['shell.external', net.source],
                    ['shell.delivered', net.delivery],
                    ['shell.spill', net.spill],
                  ] as const
                ).map(([key, amount]) => {
                  const quantity = resultQuantity(net.resourceId, amount, evidence)
                  return (
                    <div key={key}>
                      <dt>{t(key)}</dt>
                      <dd>
                        {quantity.value} {quantity.unit}
                      </dd>
                    </div>
                  )
                })}
              </dl>
            ) : (
              <p className={styles.hint}>
                {t(
                  evidence.netKinds[net.id] === 'capacity'
                    ? 'canvas.capacity_and_operating_state'
                    : 'canvas.fixed_operating_state',
                )}
              </p>
            )}
            <details>
              <summary>{t('shell.netIdentity')}</summary>
              <code>{net.id}</code>
            </details>
          </section>
        ))}
      </details>
      <details className={styles.section}>
        <summary>
          {t('shell.startup')} · {t('shell.pending')}
          <Icon name="chevronRight" size={14} />
        </summary>
        <p className={styles.hint}>{t('shell.startupHint')}</p>
        {result.startup ? (
          <>
            <p>{t('shell.catalysts')}</p>
            {result.startup.catalysts.length ? (
              result.startup.catalysts.map((item, index) => (
                <div key={`${item.nodeId}:${index}`}>
                  <small>{evidence.recipes[item.nodeId]?.machine_name ?? item.nodeId}</small>
                  <ResultResourceRow
                    resourceId={item.resourceId}
                    amount={item.canonicalAmount}
                    evidence={evidence}
                    kind="occupancy"
                  />
                </div>
              ))
            ) : (
              <p>{t('shell.notDeclared')}</p>
            )}
            <p>
              {t('shell.cycles')}
              {result.startup.cycles
                .map(cycle => cycle.map(id => evidence.recipes[id]?.machine_name ?? id).join(', '))
                .join('；') || t('shell.noCycles')}
            </p>
            {result.startup.preheat.map(item => (
              <p key={item.nodeId}>
                {evidence.recipes[item.nodeId]?.machine_name ?? item.nodeId}：{item.requirement}
              </p>
            ))}
          </>
        ) : (
          <p>{t('shell.noStartup')}</p>
        )}
      </details>
      <details className={styles.section}>
        <summary>
          {t('shell.internal')}
          <Icon name="chevronRight" size={14} />
        </summary>
        {internal.length ? (
          <ul className={styles.internal}>
            {internal.map(id => (
              <li key={id} title={id}>
                {evidence.resources[id]?.name || parseResourceId(id).id}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>{t('summary.noInternal')}</p>
        )}
      </details>
    </div>
  )
}
