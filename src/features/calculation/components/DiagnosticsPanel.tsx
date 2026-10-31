import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { t, useTranslation } from '@/common/i18n'
import type { ActiveLimit, DiagnosticReport } from '../diagnostics'
import styles from './DiagnosticsPanel.module.css'
import { useState } from 'react'

/** Display hypothetical deficits separately from runnable results.
 * @param props - Separate diagnostic evidence and location callback.
 * @param props.report - Hypothetical deficit explanation.
 * @param props.limits - Verified capacity and bound slacks.
 * @param props.onLocate - Locate implicated nodes and ports.
 * @param props.onTrial - Optional explicit expansion action.
 * @returns Diagnostic and capacity controls, or null when no evidence exists.
 */
export function DiagnosticsPanel(props: {
  report?: DiagnosticReport
  limits?: ActiveLimit[]
  onLocate: (nodeIds: string[], portKeys: string[]) => void
  onTrial?: (id: string) => void
}) {
  useTranslation()
  const { report, limits = [], onLocate } = props
  const [onlyBinding, setOnlyBinding] = useState(true)
  const [kind, setKind] = useState('all')
  if (!report && !limits.length) return null
  const labels = {
    missing_supply: t('canvas.supply_shortfall'),
    missing_outlet: t('canvas.additional_outlet_required'),
    capacity_shortfall: t('canvas.capacity_shortfall'),
  }
  return (
    <details
      className={styles.panel}
      aria-label={t('canvas.constraint_diagnostics')}
      open={Boolean(report)}
    >
      <summary>
        {report
          ? t('canvas.why_production_could_not_complete')
          : t('canvas.capacity_and_bottlenecks')}
      </summary>
      {report && (
        <section>
          <strong>{t('canvas.infeasibility_diagnostics')}</strong>
          <p>
            {report.status === 'stale'
              ? t('problem.oldEvidence')
              : translateDiagnostic(report.message)}
          </p>
          {['explained', 'incomplete'].includes(report.status) && (
            <>
              <select
                aria-label={t('problem.filter')}
                value={kind}
                onChange={event => setKind(event.target.value)}
              >
                <option value="all">{t('problem.all')}</option>
                {Object.entries(labels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              {!report.issues.some(issue => kind === 'all' || issue.kind === kind) && (
                <p>{t('problem.noEvidence')}</p>
              )}
              {report.issues
                .filter(issue => kind === 'all' || issue.kind === kind)
                .map(issue => (
                  <button
                    key={`${issue.rowId}:${issue.kind}`}
                    onClick={() => onLocate(issue.nodeIds, issue.portKeys)}
                  >
                    {labels[issue.kind]}
                    {issue.resourceId ? ` · ${issue.resourceId}` : ''}：
                    {issue.amount.toPrecision(6)} {issue.unitLabel ?? t('problem.unknownUnit')} ·{' '}
                    {issue.nodeIds.join('、')}
                  </button>
                ))}
            </>
          )}
          <details>
            <summary>{t('canvas.diagnostic_assumptions')}</summary>
            {report.assumptions.map(item => (
              <p key={item}>{translateDiagnostic(item)}</p>
            ))}
          </details>
        </section>
      )}
      {limits.length > 0 && (
        <section>
          <strong>{t('canvas.capacity_and_limits')}</strong>
          <p>{t('canvas.at_capacity_means_a_constraint_is_reached')}</p>
          <label>
            <input
              type="checkbox"
              checked={onlyBinding}
              onChange={event => setOnlyBinding(event.target.checked)}
            />
            {t('problem.onlyBinding')}
          </label>
          {onlyBinding && !limits.some(limit => limit.atLimit) && <p>{t('problem.noBinding')}</p>}
          {limits
            .filter(limit => !onlyBinding || limit.atLimit)
            .map(limit => (
              <div key={limit.id}>
                <button onClick={() => onLocate(limit.nodeIds, limit.portKeys)}>
                  {t(`problem.limit.${limit.kind ?? 'unknown'}`)}
                  {limit.resourceId ? ` · ${limit.resourceId}` : ''} · {limit.nodeIds.join('、')}：
                  {limit.atLimit
                    ? t('problem.limitReached')
                    : t('canvas.slack', {
                        p0: `${limit.slack.toPrecision(6)} ${limit.kind === 'operation' ? t('problem.equivalentMachines') : (limit.unitLabel ?? t('problem.unknownUnit'))}`,
                      })}
                </button>
                {props.onTrial && (
                  <button onClick={() => props.onTrial!(limit.id)}>{t('trial.open')}</button>
                )}
              </div>
            ))}
        </section>
      )}
    </details>
  )
}
