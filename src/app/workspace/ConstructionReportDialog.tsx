import { useMemo, useState } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import {
  buildConstructionReport,
  filterConstructionReport,
  constructionReportJSON,
  constructionReportCSV,
  type ConstructionReport,
} from '@/features/canvas/constructionReport'
import styles from './ConstraintTrialDialog.module.css'

/** Inspect captured construction evidence and export only current verified results.
 * @param props - Dialog dismissal callback.
 * @param props.onClose - Close the report without modifying the canvas.
 * @returns A searchable machine report with separate document-wide installation occupancy.
 */
export function ConstructionReportDialog({
  onClose,
}: {
  /** Close the construction report dialog. */
  onClose: () => void
}) {
  const { t, locale } = useTranslation()
  const dialog = useModalDialog({ onRequestClose: onClose })
  const result = useCanvasStore(state => state.lastCalculationResult)
  const evidence = useCanvasStore(state => state.resultEvidence)
  const status = useCanvasStore(state => state.calculationStatus)
  const groups = useCanvasStore(state => state.groups)
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<NonNullable<ConstructionReport['selection']>['mode']>('all')
  const [groupFilter, setGroupFilter] = useState('')
  const [error, setError] = useState('')
  const groupId = groupFilter === '' ? undefined : (JSON.parse(groupFilter) as string | null)
  const groupMissing = typeof groupId === 'string' && !groups.some(group => group.id === groupId)
  const report = useMemo(
    () => (result && evidence ? buildConstructionReport(result, evidence, groups) : null),
    [result, evidence, groups],
  )
  const filtered = useMemo(
    () =>
      report
        ? filterConstructionReport(report, {
            query,
            mode,
            ...(groupId !== undefined && { groupId }),
          })
        : null,
    [report, query, mode, groupId],
  )
  const current = status === 'success' || status === 'feasible'
  const hasExportEvidence =
    current && result?.has_verified_solution === true && filtered?.hasVerifiedSolution === true
  const canExport = hasExportEvidence && !groupMissing
  /**
   * Format a numeric quantity for the report’s active locale.
   * @param value - Report quantity to render.
   * @returns Localized quantity or the translated unknown-quantity label.
   */
  const number = (value: number | null) =>
    value === null
      ? t('build.quantityUnknown')
      : new Intl.NumberFormat(locale, { maximumSignificantDigits: 8 }).format(value)
  /**
   * Resolve the report label for a node group.
   * @param id - Document group identifier.
   * @returns Group label, the ungrouped label for null, or the identifier when the group is missing.
   */
  const groupName = (id: string | null) => {
    if (id === null) return t('build.ungrouped')
    if (!report) return id
    const group = report.groups.find(item => item.id === id)
    if (!group) return id
    return report.groups.some(item => item.id !== id && item.name === group.name)
      ? `${group.name} · ${id}`
      : group.name
  }
  /**
   * Export the construction report in the selected format.
   * @param format - Output file format.
   */
  const download = (format: 'json' | 'csv') => {
    const state = useCanvasStore.getState()
    if (
      !canExport ||
      state.lastCalculationResult !== result ||
      state.resultEvidence !== evidence ||
      state.groups !== groups ||
      !['success', 'feasible'].includes(state.calculationStatus)
    )
      return
    setError('')
    let url: string | undefined
    try {
      const content =
        format === 'json' ? constructionReportJSON(filtered) : constructionReportCSV(filtered)
      url = URL.createObjectURL(
        new Blob([content], {
          type: format === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8',
        }),
      )
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `omniflow-construction.${format}`
      document.body.appendChild(anchor)
      try {
        anchor.click()
      } finally {
        anchor.remove()
      }
    } catch (failure) {
      setError(String(failure))
    } finally {
      if (url) URL.revokeObjectURL(url)
    }
  }
  return (
    <dialog {...dialog} className={styles.dialog} aria-labelledby="construction-report-title">
      <h2 id="construction-report-title">{t('build.title')}</h2>
      <p role="status">{t(`shell.${status}`)}</p>
      {!current && result ? (
        <p>{t('build.retained')}</p>
      ) : (
        !hasExportEvidence && <p>{t('build.unverified')}</p>
      )}
      {!filtered ? (
        <p>{t('build.noResult')}</p>
      ) : (
        <>
          <label>
            {t('build.search')}
            <input
              autoFocus
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          </label>
          <label>
            {t('build.filter')}
            <select value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
              {(['all', 'existing', 'additional', 'unknown'] as const).map(value => (
                <option key={value} value={value}>
                  {t(`build.${value}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('build.groupFilter')}
            <select
              aria-label={t('build.groupFilter')}
              value={groupFilter}
              onChange={event => setGroupFilter(event.target.value)}
            >
              <option value="">{t('build.allGroups')}</option>
              <option value="null">{t('build.ungrouped')}</option>
              {groups.map(group => (
                <option key={group.id} value={JSON.stringify(group.id)}>
                  {group.name} · {group.id}
                </option>
              ))}
              {groupMissing && (
                <option value={groupFilter} disabled>
                  {t('build.missingGroupOption', { id: groupId })}
                </option>
              )}
            </select>
          </label>
          {groupMissing && <p role="alert">{t('build.missingGroup')}</p>}
          <p>{t('build.groupScope')}</p>
          <p>{t('build.machineUnits')}</p>
          {!filtered.machines.length ? (
            <p>{t('build.empty')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th style={{ width: '25%' }}>{t('build.machine')}</th>
                  <th>{t('build.planned')}</th>
                  <th>{t('build.existingAmount')}</th>
                  <th>{t('build.additionalAmount')}</th>
                  <th>{t('build.operating')}</th>
                  <th>{t('build.utilization')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.machines.map(machine => (
                  <tr key={machine.nodeId}>
                    <th>
                      {machine.name}
                      <br />
                      <small>{machine.nodeId}</small>
                      <br />
                      <small style={{ overflowWrap: 'anywhere' }}>
                        {t('build.machineGroup', { name: groupName(machine.groupId) })}
                      </small>
                    </th>
                    <td>{number(machine.planned)}</td>
                    <td>{number(machine.existing)}</td>
                    <td>{number(machine.additional)}</td>
                    <td>{number(machine.operating)}</td>
                    <td>
                      {machine.utilization === null
                        ? t('build.quantityUnknown')
                        : `${number(machine.utilization * 100)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h3>{t('build.occupancy')}</h3>
          <p>{t('build.occupancyNote')}</p>
          {!filtered.occupancy.length && <p>{t('build.noOccupancy')}</p>}
          <table>
            <thead>
              <tr>
                <th>{t('build.resource')}</th>
                <th>{t('build.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.occupancy.map(item => (
                <tr key={item.resourceId}>
                  <th>
                    {item.name}
                    <br />
                    <small>{item.resourceId}</small>
                  </th>
                  <td>
                    {number(item.displayAmount)}
                    {item.displayUnit ? ` ${item.displayUnit}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>{t('build.exportScope')}</p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button onClick={onClose}>{t('common.close')}</button>
        <button disabled={!canExport} onClick={() => download('json')}>
          {t('build.exportJSON')}
        </button>
        <button disabled={!canExport} onClick={() => download('csv')}>
          {t('build.exportCSV')}
        </button>
      </footer>
    </dialog>
  )
}
