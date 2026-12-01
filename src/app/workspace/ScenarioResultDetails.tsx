import { useMemo } from 'react'
import { useTranslation } from '@/common/i18n'
import { createQuantityFormatter } from '@/common/utils/format'
import {
  compareScenarioInstallations,
  compareScenarioQuantities,
  type ScenarioCalculation,
  type ScenarioComparisonRun,
} from '@/features/calculation/scenarioComparison'

/** Present the status, objective comparisons and available physical results for one run.
 * @param props - Result from the dialog's active comparison.
 * @param props.result - Request-bound evidence and comparison outcomes.
 * @returns Numerical results in their original display order.
 */
export function ScenarioNumericalResults({ result }: { result: ScenarioComparisonRun }) {
  const { t } = useTranslation()
  return (
    <>
      <p role="status">{t(`trial.run.${result.status}`)}</p>
      <p>
        {t('trial.status', {
          before: result.baseline ? t(`trial.status.${result.baseline.response.status}`) : '—',
          after: result.candidate ? t(`trial.status.${result.candidate.response.status}`) : '—',
        })}
      </p>
      {result.objectives.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>{t('scenario.objective')}</th>
              <th>{t('trial.baseline')}</th>
              <th>{t('trial.candidate')}</th>
              <th>{t('trial.conclusion')}</th>
            </tr>
          </thead>
          <tbody>
            {result.objectives.map(item => (
              <tr key={item.id}>
                <th>
                  {t('scenario.priority', {
                    value:
                      result.baseline?.model.request.objectives.find(
                        objective => objective.id === item.id,
                      )?.priority ??
                      result.candidate?.model.request.objectives.find(
                        objective => objective.id === item.id,
                      )?.priority ??
                      '—',
                  })}
                </th>
                <td>{item.baseline ?? '—'}</td>
                <td>{item.candidate ?? '—'}</td>
                <td>
                  {item.conclusion === 'incomparable'
                    ? t('scenario.incomparable')
                    : t(`trial.conclusion.${item.conclusion}`)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {result.baseline && result.candidate && (
        <ScenarioResultDetails baseline={result.baseline} candidate={result.candidate} />
      )}
    </>
  )
}

/** Show independently projected physical quantities without ranking incomparable conditions.
 * @param props - Exact request-bound results for the selected scenarios.
 * @param props.baseline - Baseline model and validated response.
 * @param props.candidate - Candidate model and validated response.
 * @returns Resource and installation tables with explicit missing and unknown values.
 */
export function ScenarioResultDetails({
  baseline,
  candidate,
}: {
  baseline: ScenarioCalculation
  candidate: ScenarioCalculation
}) {
  const { t, locale } = useTranslation()
  const quantities = useMemo(
    () => compareScenarioQuantities(baseline, candidate),
    [baseline, candidate],
  )
  const installations = useMemo(
    () => compareScenarioInstallations(baseline, candidate),
    [baseline, candidate],
  )
  const formatter = createQuantityFormatter(locale)
  /**
   * Format a comparison quantity for the active locale.
   * @param value - Numeric value to display.
   * @returns Localized number or the translated unknown label.
   */
  const number = (value: number | null | undefined) =>
    value == null ? t('scenario.unknown') : formatter(value)
  /**
   * Look up a node’s display name in a comparison result.
   * @param calculation - Calculation result containing node labels.
   * @param nodeId - Canvas node identifier.
   * @returns Recipe machine name, or the node identifier when no machine name is available.
   */
  const name = (calculation: ScenarioCalculation, nodeId: string | undefined) =>
    nodeId ? calculation.model.recipeDefinitions[nodeId]?.machine_name || nodeId : ''
  /**
   * Display a node rename when both sides provide different names.
   * @param before - Display name from the baseline side.
   * @param after - Display name from the comparison side.
   * @returns Shared or sole available name, or both names joined by a change arrow.
   */
  const names = (before: string, after: string) =>
    before === after || !after ? before : !before ? after : `${before} → ${after}`
  /**
   * Render the quantity and unit for one side of a comparison row.
   * @param side - Quantity information for that side.
   * @returns Rendered quantity and unit, or the translated absent label.
   */
  const quantityCell = (side: (typeof quantities)[number]['baseline']) => {
    if (!side) return t('scenario.absent')
    const unit =
      side.unit === 'operating_equivalent'
        ? t('problem.equivalentMachines')
        : (side.unit ?? t('problem.unknownUnit'))
    return (
      <>
        {number(side.value)} {unit}
        <br />
        {side.resourceId}
      </>
    )
  }
  return (
    <>
      <h3>{t('trial.quantities')}</h3>
      <p>{t('scenario.quantityScope')}</p>
      <table>
        <thead>
          <tr>
            <th>{t('trial.quantity')}</th>
            <th>{t('trial.baseline')}</th>
            <th>{t('trial.candidate')}</th>
            <th>{t('scenario.delta')}</th>
          </tr>
        </thead>
        <tbody>
          {quantities.map(item => {
            const origin = item.candidate ?? item.baseline
            if (!origin) return null
            const label = names(
              name(baseline, item.baseline?.nodeId),
              name(candidate, item.candidate?.nodeId),
            )
            return (
              <tr key={item.id}>
                <th>
                  {label} · {t(`trial.quantityKind.${origin.kind}`)}
                </th>
                <td>{quantityCell(item.baseline)}</td>
                <td>{quantityCell(item.candidate)}</td>
                <td>
                  {item.comparable
                    ? number(item.delta)
                    : item.baseline && item.candidate
                      ? t('scenario.quantityDifferent')
                      : t('scenario.notCompared')}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {installations.length > 0 && (
        <>
          <h3>{t('trial.installation')}</h3>
          <p>{t('trial.installationNote')}</p>
          <table>
            <thead>
              <tr>
                <th>{t('trial.quantity')}</th>
                <th>{t('trial.baseline')}</th>
                <th>{t('trial.candidate')}</th>
                <th>{t('scenario.delta')}</th>
              </tr>
            </thead>
            <tbody>
              {installations.flatMap(item =>
                (
                  [
                    'planned_installed',
                    'existing_installed',
                    'additional_installed',
                    'utilization',
                  ] as const
                ).map(metric => {
                  /**
                   * Format an optional result value for display.
                   * @param value - Numeric value, when available.
                   * @returns Localized metric value or the unknown label.
                   */
                  const display = (value: number | null | undefined) =>
                    value == null
                      ? t('scenario.unknown')
                      : metric === 'utilization'
                        ? `${number(value * 100)}%`
                        : number(value)
                  return (
                    <tr key={`${item.nodeId}:${metric}`}>
                      <th>
                        {names(name(baseline, item.nodeId), name(candidate, item.nodeId))} ·{' '}
                        {t(`trial.installation.${metric}`)}
                      </th>
                      <td>
                        {item.baselinePresent
                          ? display(item.baseline?.[metric])
                          : t('scenario.absent')}
                      </td>
                      <td>
                        {item.candidatePresent
                          ? display(item.candidate?.[metric])
                          : t('scenario.absent')}
                      </td>
                      <td>
                        {item.comparable
                          ? metric === 'utilization' && item.delta?.[metric] != null
                            ? t('scenario.percentagePoints', {
                                value: number(item.delta[metric] * 100),
                              })
                            : display(item.delta?.[metric])
                          : item.baselinePresent && item.candidatePresent
                            ? t('scenario.quantityDifferent')
                            : t('scenario.notCompared')}
                      </td>
                    </tr>
                  )
                }),
              )}
            </tbody>
          </table>
        </>
      )}
    </>
  )
}
