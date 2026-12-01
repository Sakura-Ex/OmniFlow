import { classNames } from '@/common/components/classNames'
import { getRecipeTypeTraitEditor } from '../recipeTypes/recipeType.ui.registry'
import { recipeTypeDisplayName } from '@/common/i18n/resourceLabels'
import { t } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import { Combobox } from '@/common/components/Combobox'
import { formatOpExRate } from '@/common/utils/format'
import { recipeTypes } from '@/data/recipeTypes'
import { useState } from 'react'
import type { RecipeTypeDefinition, Resource } from '@/common/types/resource'
import type { RecipeScalingGroup, UtilityItem } from './useRecipeSettingsController'
import { ResourceDefinitionList } from '@/features/resource-registry/components/ResourceDefinitionList'
import { UTILITY_COLUMNS } from '@/features/resource-registry/components/ResourceDefinitionRow.config'
import editorStyles from './RecipeSettings.module.css'
import layoutStyles from './RecipeEditor.module.css'

/** Inputs required to render machine properties and utility configuration. */
type RecipeCoreSettingsProps = {
  recipeTypeId: string
  recipeType: RecipeTypeDefinition
  typeConfiguration?: Record<string, unknown>
  machineName: string
  baseDurationSeconds: number
  previewDurationSeconds: number
  utilityItems: UtilityItem[]
  utilityRateMap: Map<string, number>
  categoryOptions: { id: string; displayName: string }[]
  scalingPorts: { group: RecipeScalingGroup; ports: Resource[] }[]
  onRecipeTypeChange: (nextId: string) => void
  onMachineNameChange: (value: string) => void
  onBaseDurationChange: (value: number) => void
  onTypeConfigurationChange: (key: string, value: unknown) => void
  onUpdateUtility: (index: number, patch: Partial<Resource>) => void
  onAddUtility: () => void
  onRemoveUtility: (index: number) => void
  onToggleUtilityRouting: (index: number) => void
  onToggleUtilityIO: (item: UtilityItem) => void
  isFixedUtility: (port: Resource) => boolean
  isUtilityFieldLocked: (port: Resource, key: keyof Resource) => boolean
  onPortScalingChange: (
    group: RecipeScalingGroup,
    index: number,
    value: Resource['scaling'],
  ) => void
}

/**
 * Format a duration value into a human-readable string.
 * @param value - The duration in seconds.
 * @returns Seconds with an `s` suffix, or an invalid-duration label.
 */
function formatDuration(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return t('canvas.invalid_duration')
  return `${formatOpExRate(value)}s`
}

/**
 * Get the localized label for a form array used in advanced scaling.
 * @param group - Recipe form port group.
 * @returns Localized group label.
 */
function scalingGroupLabel(group: RecipeScalingGroup): string {
  if (group === 'base_inputs') return t('canvas.recipe_inputs')
  if (group === 'base_outputs') return t('canvas.recipe_outputs')
  if (group === 'base_utility_inputs') return t('canvas.facilityInputs')
  return t('canvas.facilityOutputs')
}

/**
 * Render machine properties, fixed utilities and advanced port scaling.
 * @param props - Recipe type, main fields, utility actions and scaling actions.
 * @returns The central machine settings panel.
 */
export function RecipeCoreSettings(props: RecipeCoreSettingsProps) {
  const {
    recipeTypeId,
    recipeType,
    typeConfiguration,
    machineName,
    baseDurationSeconds,
    previewDurationSeconds,
    utilityItems,
    utilityRateMap,
    categoryOptions,
    scalingPorts,
    onRecipeTypeChange,
    onMachineNameChange,
    onBaseDurationChange,
    onTypeConfigurationChange,
    onUpdateUtility,
    onAddUtility,
    onRemoveUtility,
    onToggleUtilityRouting,
    onToggleUtilityIO,
    isFixedUtility,
    isUtilityFieldLocked,
    onPortScalingChange,
  } = props
  const [utilityEditorOpen, setUtilityEditorOpen] = useState(false)
  /** Open the utility editor and append a utility port. */
  const addUtility = () => {
    setUtilityEditorOpen(true)
    onAddUtility()
  }

  return (
    <section
      className={classNames(
        editorStyles['recipe-settings__column'],
        editorStyles['recipe-settings__column--core'],
        layoutStyles.settingsSection,
      )}
    >
      <h4>{t('canvas.machine_properties')}</h4>

      <label className={editorStyles['recipe-editor__field']}>
        <span>{t('canvas.recipe_type')}</span>
        <Combobox
          value={recipeTypeId}
          aria-label={t('canvas.recipe_type')}
          options={recipeTypes.map(item => ({
            value: item.id,
            label: recipeTypeDisplayName(item.id, item.name),
          }))}
          onChange={onRecipeTypeChange}
        />
      </label>

      <label className={editorStyles['recipe-editor__field']}>
        <span>{t('canvas.machine_name')}</span>
        <input
          type="text"
          value={machineName}
          onChange={event => onMachineNameChange(event.target.value)}
        />
      </label>

      <label className={editorStyles['recipe-editor__field']}>
        <span>{t('canvas.base_duration_s')}</span>
        <div
          className={classNames(
            editorStyles['recipe-editor__row'],
            editorStyles['recipe-editor__row--utility-no-buttons'],
          )}
        >
          <span className={editorStyles['recipe-editor__row-label']}>{t('canvas.duration')}</span>
          <div className={editorStyles['recipe-editor__input-wrap']}>
            <input
              type="number"
              min={0}
              step={0.05}
              value={baseDurationSeconds}
              onChange={event => onBaseDurationChange(Number(event.target.value) || 0)}
            />
            <span className={editorStyles['recipe-editor__input-suffix']}>s</span>
          </div>
          <span />
          <span className={editorStyles['recipe-editor__row-rate']}>
            {formatDuration(previewDurationSeconds)}
          </span>
        </div>
      </label>

      {recipeType.traits && Object.keys(recipeType.traits).length > 0 && (
        <div className={editorStyles['recipe-settings__modifier-pool']}>
          <h5>{t('canvas.hardware_parameters')}</h5>
          {Object.entries(recipeType.traits).map(([traitKey, traitDefinition]) => {
            const TraitEditor = getRecipeTypeTraitEditor(recipeTypeId, traitKey)
            if (TraitEditor) {
              return (
                <TraitEditor
                  key={traitKey}
                  value={typeConfiguration?.[traitKey] ?? traitDefinition.default}
                  onChange={value => onTypeConfigurationChange(traitKey, value)}
                />
              )
            }
            return (
              <div className={editorStyles['recipe-settings__control']} key={traitKey}>
                <span>{traitDefinition.label}</span>
                <span style={{ color: 'var(--muted)', fontSize: 12 }}>
                  {JSON.stringify(typeConfiguration?.[traitKey] ?? traitDefinition.default)}
                </span>
              </div>
            )
          })}
        </div>
      )}

      <div className={editorStyles['recipe-settings__modifier-pool']}>
        <h5>{t('canvas.utility_usage')}</h5>
        {utilityItems.length === 0 ? (
          <>
            <p className={editorStyles['recipe-editor__empty']}>{t('canvas.no_utilities')}</p>
            <button
              className={classNames(
                editorStyles['recipe-editor__btn'],
                editorStyles['recipe-editor__btn--ghost'],
              )}
              type="button"
              onClick={addUtility}
            >
              <Icon name="plus" /> {t('canvas.add_utility')}
            </button>
          </>
        ) : (
          <>
            {utilityItems.map((item, index) => (
              <p className={editorStyles['recipe-editor__empty']} key={item.portId ?? index}>
                {item.is_utility_output ? t('canvas.outputs') : t('canvas.inputs')} ·{' '}
                {item.id || t('canvas.unnamed_resource')}
              </p>
            ))}
            <details
              open={utilityEditorOpen}
              onToggle={event => setUtilityEditorOpen(event.currentTarget.open)}
            >
              <summary className={editorStyles['recipe-settings__utility-label-text']}>
                <span className={editorStyles.summaryIcon}>
                  <Icon name="chevronRight" size={13} />
                </span>{' '}
                {t('canvas.edit_utility_usage')}
              </summary>
              <ResourceDefinitionList<UtilityItem>
                items={utilityItems}
                columns={UTILITY_COLUMNS}
                emptyMessage={t('canvas.no_fixed_utilities_in_this_recipe_type')}
                addLabel={t('canvas.add_utility')}
                onUpdateItem={onUpdateUtility}
                onAddItem={addUtility}
                onRemoveItem={onRemoveUtility}
                onToggleRoutingItem={onToggleUtilityRouting}
                onIoTToggleItem={(_index, item) => onToggleUtilityIO(item)}
                rateMap={utilityRateMap}
                categoryOptions={categoryOptions}
                getCanDelete={item => !isFixedUtility(item)}
                getAmountLocked={item => isUtilityFieldLocked(item, 'amount')}
                getRoutingLocked={item => isUtilityFieldLocked(item, 'routing_mode')}
                getCategoryLocked={item => isUtilityFieldLocked(item, 'category')}
                getIdLocked={item => isUtilityFieldLocked(item, 'id')}
                getTimeBaseLocked={item => isUtilityFieldLocked(item, 'time_base')}
                getProbabilityLocked={item => isUtilityFieldLocked(item, 'probability')}
                getIoToggleLocked={isFixedUtility}
              />
            </details>
          </>
        )}
      </div>

      <details className={layoutStyles.advancedSettings}>
        <summary>
          <span className={editorStyles.summaryIcon}>
            <Icon name="chevronRight" size={13} />
          </span>{' '}
          {t('canvas.advanced_how_usage_scales_with_equipment')}
        </summary>
        {scalingPorts.flatMap(({ group, ports }) =>
          ports.map((port, index) => (
            <label className={layoutStyles.scalingField} key={port.portId ?? `${group}${index}`}>
              <span>
                {scalingGroupLabel(group)} · {port.id || t('canvas.unnamed_resource')}
              </span>
              <Combobox
                disabled={isUtilityFieldLocked(port, 'scaling')}
                value={port.scaling ?? 'per_cycle'}
                aria-label={t('canvas.scaling_mode', {
                  p0: scalingGroupLabel(group),
                  p1: port.id || t('canvas.unnamed_resource'),
                })}
                onChange={value => onPortScalingChange(group, index, value as Resource['scaling'])}
                options={[
                  { value: 'per_cycle', label: t('canvas.per_recipe_cycle') },
                  { value: 'per_parallel_slot', label: t('canvas.per_parallel_slot') },
                  { value: 'per_running_machine', label: t('canvas.per_running_machine') },
                  {
                    value: 'per_installed_machine',
                    label: t('canvas.per_installed_machine_fixed_load'),
                  },
                ]}
              />
            </label>
          )),
        )}
      </details>
    </section>
  )
}
