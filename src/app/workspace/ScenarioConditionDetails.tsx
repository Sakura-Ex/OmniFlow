import { useTranslation } from '@/common/i18n'
import type {
  ScenarioConditionDetail,
  ScenarioFieldChange,
} from '@/features/file-io/scenarioSnapshots'

const fieldLabels = {
  machine_name: 'canvas.machine_name',
  recipe_type_id: 'canvas.recipe_type',
  duration_seconds: 'canvas.base_duration_s',
  inputs: 'canvas.inputs',
  outputs: 'canvas.outputs',
  utility_inputs: 'canvas.utility_inputs',
  utility_outputs: 'canvas.utility_outputs',
  amount: 'editor.amount',
  probability: 'editor.probability',
  operatingUpper: 'canvas.operating_limit',
  installed: 'scenario.fieldLabels.installed',
  existing: 'trial.installation.existing_installed',
  position: 'scenario.fieldLabels.position',
  capacity: 'scenario.fieldLabels.capacity',
  boundary: 'scenario.fieldLabels.boundary',
  mode: 'scenario.fieldLabels.mode',
  priority: 'scenario.fieldLabels.priority',
  weight: 'scenario.fieldLabels.weight',
  scale: 'scenario.fieldLabels.scale',
  active_modifiers: 'scenario.fieldLabels.active_modifiers',
  uiState: 'scenario.fieldLabels.uiState',
  recipe_type_parameters: 'scenario.fieldLabels.recipe_type_parameters',
  recipe_type_configuration: 'scenario.fieldLabels.recipe_type_configuration',
  recipe_type_utility_overrides: 'scenario.fieldLabels.recipe_type_utility_overrides',
  ticksPerSecond: 'scenario.fieldLabels.ticksPerSecond',
  unit: 'scenario.fieldLabels.unit',
} as const

/** Expand changed objects into exact saved input values without showing computed recipe fields.
 * @param props - Located condition changes and optional human-readable object names.
 * @param props.changes - Changes from compareScenarioConditionDetails.
 * @param props.objectNames - Names keyed by object identity, with identity retained for ambiguity.
 * @returns Accessible expandable rows with baseline/candidate values and explicit missing states.
 */
export function ScenarioConditionDetails({
  changes,
  objectNames,
}: {
  changes: ScenarioConditionDetail[]
  objectNames?: ReadonlyMap<string, string>
}) {
  const { t } = useTranslation()
  /** Format a changed object's optional display name alongside its persistent ID.
   * @param id - Changed object identity.
   * @returns Label for the change summary.
   */
  const objectLabel = (id: string) => {
    const name = objectNames?.get(id)
    return name === undefined ? id : `${name} · ${id}`
  }
  /**
   * Resolve a localized name for a changed scenario field.
   * @param path - Path identifying the changed condition.
   * @returns Human-readable path with localized field names.
   */
  const fieldName = (path: string[]) =>
    path.length
      ? path
          .map(segment =>
            /^\d+$/.test(segment)
              ? t('scenario.item', { value: Number(segment) + 1 })
              : Object.hasOwn(fieldLabels, segment)
                ? t(fieldLabels[segment as keyof typeof fieldLabels])
                : segment,
          )
          .join(' › ')
      : t('scenario.wholeObject')
  /**
   * Format a scenario input value according to its field and category.
   * @param field - Changed condition field.
   * @param input - Input value on one side of the comparison.
   * @param category - Condition category used to interpret the input.
   * @returns Localized field value or a label for missing or unset input.
   */
  const value = (
    field: ScenarioFieldChange,
    input: unknown,
    category: ScenarioConditionDetail['category'],
  ) => {
    if (input === undefined) return t('scenario.missing')
    if (input === null) {
      const path = field.path.join('.')
      const unlimited =
        (category === 'machines' && path === 'operatingUpper') ||
        (category === 'ports' && path === 'boundary.capacity') ||
        (category === 'nodes' && path === 'data.capacity')
      return t(
        unlimited
          ? 'scenario.unlimited'
          : category === 'machines' && path === 'installed'
            ? 'scenario.automaticInstallation'
            : 'scenario.unset',
      )
    }
    if (typeof input === 'boolean') return t(input ? 'scenario.yes' : 'scenario.no')
    if (input === '') return t('scenario.emptyString')
    if (typeof input === 'number') return String(input)
    if (typeof input === 'string') return input
    const stringify: (value: unknown) => string | undefined = JSON.stringify
    return stringify(input) ?? t('scenario.unset')
  }
  return (
    <div>
      {changes.map(change => (
        <details key={`${change.category}:${change.id}`}>
          <summary>
            {t(`scenario.category.${change.category}`)} · {objectLabel(change.id)} ·{' '}
            {t(`scenario.change.${change.kind}`)}
          </summary>
          <table aria-label={t('scenario.fields')}>
            <thead>
              <tr>
                <th>{t('scenario.field')}</th>
                <th>{t('trial.baseline')}</th>
                <th>{t('trial.candidate')}</th>
              </tr>
            </thead>
            <tbody>
              {change.fields.map(field => (
                <tr key={JSON.stringify(field.path)}>
                  <th>{fieldName(field.path)}</th>
                  <td>{value(field, field.baseline, change.category)}</td>
                  <td>{value(field, field.candidate, change.category)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ))}
    </div>
  )
}
