import { useMemo } from 'react'
import { useTranslation } from '@/common/i18n'
import { createQuantityFormatter } from '@/common/utils/format'
import {
  compareScenarioInstallations,
  compareScenarioQuantities,
  type ScenarioCalculation,
} from '@/features/calculation/scenarioComparison'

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
  const number = (value: number | null | undefined) =>
    value == null ? t('scenario.unknown') : formatter(value)
  const name = (calculation: ScenarioCalculation, nodeId: string | undefined) =>
    nodeId ? calculation.model.recipeDefinitions[nodeId]?.machine_name || nodeId : ''
  const names = (before: string, after: string) =>
    before === after || !after ? before : !before ? after : `${before} → ${after}`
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
            const origin = item.candidate ?? item.baseline!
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
