import { useMemo, useState } from 'react'
import { useTranslation } from '@/common/i18n'
import { createQuantityFormatter } from '@/common/utils/format'
import {
  constraintTrialInstallation,
  constraintTrialQuantities,
} from '@/features/calculation/constraintTrialChoices'
import type { ParameterScanRun } from '@/features/calculation/parameterScan'

/** Present independent sample evidence using each sample's own variable mapping.
 * @param props - Captured scan evidence without a fabricated baseline.
 * @param props.result - Completed samples and scan termination status.
 * @returns A narrow cross-sample table and expandable physical details.
 */
export function ParameterScanResults({ result }: { result: ParameterScanRun }) {
  const { t, locale } = useTranslation()
  const [selected, setSelected] = useState('')
  const samples = useMemo(
    () =>
      result.points.map(point => ({
        point,
        quantities: point.model
          ? constraintTrialQuantities(point.model).map((quantity, column) => ({
              ...quantity,
              // Include meaning and environment so a reused identifier cannot join unrelated quantities.
              key: JSON.stringify([
                point.model.request.variables[column].id,
                point.model.provenance.variables[column],
                quantity,
                point.model.environment,
              ]),
              name: quantity.nodeId
                ? point.model.recipeDefinitions[quantity.nodeId]?.machine_name || quantity.nodeId
                : '',
              value: point.response.solution?.values[column] ?? null,
            }))
          : [],
        installations: point.model ? constraintTrialInstallation(point.model, point.response) : [],
      })),
    [result],
  )
  const choices = [
    ...new Map(
      samples.flatMap(sample =>
        sample.quantities.map(quantity => [quantity.key, quantity] as const),
      ),
    ).values(),
  ]
  const selectedKey = choices.some(choice => choice.key === selected) ? selected : choices[0]?.key
  const formatter = createQuantityFormatter(locale)
  /**
   * Format a scan result number for the current locale.
   * @param value - Numeric quantity to render.
   * @returns Localized number or the translated unknown label.
   */
  const number = (value: number | null | undefined) =>
    value == null ? t('scenario.unknown') : formatter(value)
  /**
   * Resolve the displayed symbol for a scan result unit.
   * @param value - Unit code to look up.
   * @returns Unit symbol or localized unit label.
   */
  const unit = (value: string | undefined) =>
    value === 'operating_equivalent'
      ? t('problem.equivalentMachines')
      : (value ?? t('problem.unknownUnit'))
  /**
   * Build a display label for the selected scan quantity.
   * @param quantity - Definition of the measured quantity.
   * @returns Label combining the available quantity name, kind, and resource.
   */
  const label = (quantity: (typeof choices)[number]) =>
    [quantity.name, t(`trial.quantityKind.${quantity.kind}`), quantity.resourceId]
      .filter(Boolean)
      .join(' · ')
  /**
   * Resolve the localized status of a scan sample.
   * @param sample - Sample result to label.
   * @returns Localized solver or input validation status.
   */
  const status = (sample: (typeof samples)[number]) =>
    sample.point.status === 'invalid_input'
      ? t('scan.invalidInput')
      : t(`trial.status.${sample.point.status}`)
  /**
   * Format the selected quantity for a scan sample.
   * @param sample - Sample result whose value should be displayed.
   * @returns Formatted sample value followed by its display unit.
   */
  const value = (sample: (typeof samples)[number]) =>
    `${number(sample.point.value)} ${unit(result.unit)}`
  return (
    <section aria-label={t('scan.results')}>
      <p role="status">
        {t(`scan.run.${result.status}`)} ·{' '}
        {t('scan.completed', { done: result.points.length, total: result.values.length })}
      </p>
      <p>{t('scan.supplyScope')}</p>
      {choices.length > 0 && (
        <label>
          {t('scan.quantity')}
          <select value={selectedKey} onChange={event => setSelected(event.target.value)}>
            {choices.map(choice => (
              <option key={choice.key} value={choice.key}>
                {label(choice)} · {unit(choice.unit)}
              </option>
            ))}
          </select>
        </label>
      )}
      <table>
        <thead>
          <tr>
            <th>{t('scan.value')}</th>
            <th>{t('scan.status')}</th>
            <th>{t('trial.quantity')}</th>
          </tr>
        </thead>
        <tbody>
          {samples.map(sample => {
            const quantity = sample.quantities.find(item => item.key === selectedKey)
            return (
              <tr key={sample.point.value}>
                <th>{value(sample)}</th>
                <td>{status(sample)}</td>
                <td>
                  {quantity
                    ? `${number(quantity.value)} ${unit(quantity.unit)}`
                    : sample.point.status === 'invalid_input'
                      ? t('scenario.unknown')
                      : t('scan.quantityMissing')}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <h3>{t('scan.pointDetails')}</h3>
      {samples.map(sample => (
        <details key={sample.point.value}>
          <summary>
            {value(sample)} · {status(sample)}
          </summary>
          {sample.point.status === 'invalid_input' ? (
            <p>{sample.point.error}</p>
          ) : !sample.point.response.solution ? (
            <p>{t('scan.noSolution')}</p>
          ) : sample.point.status === 'limit_reached' ? (
            <p>{t('scan.feasibleLimited')}</p>
          ) : null}
          {sample.quantities.length > 0 && (
            <>
              <h4>{t('scan.quantities')}</h4>
              <table>
                <thead>
                  <tr>
                    <th>{t('trial.quantity')}</th>
                    <th>{t('scan.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sample.quantities.map(quantity => (
                    <tr key={quantity.key}>
                      <th>{label(quantity)}</th>
                      <td>
                        {number(quantity.value)} {unit(quantity.unit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {sample.installations.length > 0 && (
            <>
              <h4>{t('scan.installation')}</h4>
              <p>{t('trial.installationNote')}</p>
              <table>
                <thead>
                  <tr>
                    <th>{t('trial.quantity')}</th>
                    <th>{t('scan.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sample.installations.flatMap(item =>
                    (
                      [
                        'planned_installed',
                        'existing_installed',
                        'additional_installed',
                        'utilization',
                      ] as const
                    ).map(metric => {
                      const amount = item.quantities?.[metric]
                      return (
                        <tr key={`${item.nodeId}:${metric}`}>
                          <th>
                            {sample.point.model?.recipeDefinitions[item.nodeId]?.machine_name ||
                              item.nodeId}{' '}
                            · {t(`trial.installation.${metric}`)}
                          </th>
                          <td>
                            {metric === 'utilization' && amount != null
                              ? `${number(amount * 100)}%`
                              : number(amount)}
                          </td>
                        </tr>
                      )
                    }),
                  )}
                </tbody>
              </table>
            </>
          )}
        </details>
      ))}
    </section>
  )
}
