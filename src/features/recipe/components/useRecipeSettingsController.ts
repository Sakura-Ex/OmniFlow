import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { useTranslation } from '@/common/i18n'
import { useCallback, useMemo } from 'react'
import { useFormContext } from 'react-hook-form'
import type { RecipeFormData } from '@/features/recipe/components/RecipeEditor'
import type { ActiveModifier } from '@/common/types/recipe'
import type { Resource } from '@/common/types/resource'
import { listModifiers } from '@/features/modifier/modifier.registry'
import { modifierPlacementIssue } from '@/features/modifier/modifier.validation'
import { getRecipeTypeDefinition, getUtilityDefForResource } from '@/data/recipeTypes'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'

import {
  useRecipePortActions,
  type RecipePortFields,
  type RecipeScalingGroup,
  type UtilityItem,
} from './useRecipePortActions'

export type { RecipeScalingGroup, UtilityItem } from './useRecipePortActions'

/** Form arrays and calculated previews supplied by the owning recipe editor. */
export type RecipeSettingsProps = RecipePortFields & {
  onRecipeTypeChange?: (nextId: string) => void
  previewDurationSeconds: number
  previewInputRates: Resource[]
  previewOutputRates: Resource[]
}

/**
 * Sum preview rates by port so separate ports for the same resource stay distinct.
 * @param rates - Preview resources; entries without a resource ID are skipped.
 * @returns Amounts keyed by port ID, using an empty key when the port ID is absent.
 */
function buildRateMap(rates: Resource[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const rate of rates) {
    if (!rate.id) continue
    const key = rate.portId ?? ''
    map.set(key, (map.get(key) ?? 0) + rate.amount)
  }
  return map
}

/**
 * Own the recipe settings form projections and mutations.
 * @param props - Field arrays and calculated previews from the recipe editor.
 * @returns Display state, derived option lists and form actions for private sections.
 */
export function useRecipeSettingsController(props: RecipeSettingsProps) {
  const { onRecipeTypeChange, previewDurationSeconds, previewInputRates, previewOutputRates } =
    props
  const { locale } = useTranslation()
  const { watch, setValue, getValues } = useFormContext<RecipeFormData>()
  const resourceIndex = useGlobalResourceTable(state => state.entries)
  const registryCategories = useGlobalResourceTable(state => state.categories)
  const portActions = useRecipePortActions(props, registryCategories)

  const recipeTypeId = watch('recipe_type_id')
  const recipeType = getRecipeTypeDefinition(recipeTypeId)
  const machineName = watch('machine_name')
  const baseDurationSeconds = watch('base_duration_seconds')
  const baseInputs = watch('base_inputs')
  const baseOutputs = watch('base_outputs')
  const baseUtilityInputs = watch('base_utility_inputs')
  const baseUtilityOutputs = watch('base_utility_outputs')
  const activeModifiers = watch('active_modifiers')
  const typeConfiguration = watch('recipe_type_configuration')
  const modifiers = useMemo(() => listModifiers(), [])

  const categoryOptions = useMemo(
    () =>
      Object.values(registryCategories).map(category => ({
        id: category.id,
        displayName: categoryDisplayName(category.id, category.displayName, locale),
      })),
    [registryCategories, locale],
  )
  const resourceSuggestions = useMemo(() => Object.keys(resourceIndex), [resourceIndex])
  const inputRateMap = useMemo(() => buildRateMap(previewInputRates), [previewInputRates])
  const outputRateMap = useMemo(() => buildRateMap(previewOutputRates), [previewOutputRates])
  const utilityRateMap = useMemo(
    () => new Map([...inputRateMap, ...outputRateMap]),
    [inputRateMap, outputRateMap],
  )
  const utilityItems = useMemo<UtilityItem[]>(
    () => [
      ...baseUtilityInputs.map((resource, sourceIndex) => ({
        ...resource,
        is_utility_output: false,
        sourceResource: resource,
        sourceIndex,
      })),
      ...baseUtilityOutputs.map((resource, sourceIndex) => ({
        ...resource,
        is_utility_output: true,
        sourceResource: resource,
        sourceIndex,
      })),
    ],
    [baseUtilityInputs, baseUtilityOutputs],
  )
  const availableModifiers = useMemo(
    () =>
      modifiers.filter(modifier => {
        const count = activeModifiers.filter(active => active.definition_id === modifier.id).length
        return modifierPlacementIssue(recipeTypeId, modifier.id, count) === null
      }),
    [modifiers, activeModifiers, recipeTypeId],
  )
  const defaultModifierSet = useMemo(
    () => new Set(recipeType.default_modifiers),
    [recipeType.default_modifiers],
  )

  /** Delegate a recipe type transition to the editor when available, otherwise update the form field. */
  const setRecipeType = useCallback(
    (nextId: string) => {
      if (onRecipeTypeChange) onRecipeTypeChange(nextId)
      else setValue('recipe_type_id', nextId)
    },
    [onRecipeTypeChange, setValue],
  )
  /** Replace the machine name in the recipe draft. */
  const setMachineName = useCallback((value: string) => setValue('machine_name', value), [setValue])
  /** Set the unmodified cycle duration in seconds. */
  const setBaseDurationSeconds = useCallback(
    (value: number) => setValue('base_duration_seconds', value),
    [setValue],
  )

  /** Check whether the selected recipe type defines this utility. */
  const isFixedUtility = useCallback(
    (port: Resource) => Boolean(getUtilityDefForResource(port, recipeTypeId)),
    [recipeTypeId],
  )
  /** Check whether the recipe type owns the utility and restricts edits to this field. */
  const isUtilityFieldLocked = useCallback(
    (port: Resource, key: keyof Resource) => {
      const definition = getUtilityDefForResource(port, recipeTypeId)
      return Boolean(definition && !definition.editable_fields?.some(field => field === key))
    },
    [recipeTypeId],
  )

  /** Apply an update to the current modifier list in the edit session. */
  const updateActiveModifiers = useCallback(
    (update: (current: ActiveModifier[]) => ActiveModifier[]) => {
      const current = getValues('active_modifiers')
      setValue('active_modifiers', update(current))
    },
    [getValues, setValue],
  )
  /** Replace one type-specific option while preserving the other configuration fields. */
  const setTypeConfigurationValue = useCallback(
    (key: string, value: unknown) => {
      const current = getValues('recipe_type_configuration')
      setValue('recipe_type_configuration', { ...current, [key]: value })
    },
    [getValues, setValue],
  )
  const scalingPorts: { group: RecipeScalingGroup; ports: Resource[] }[] = [
    { group: 'base_inputs', ports: baseInputs },
    { group: 'base_outputs', ports: baseOutputs },
    { group: 'base_utility_inputs', ports: baseUtilityInputs },
    { group: 'base_utility_outputs', ports: baseUtilityOutputs },
  ]

  return {
    recipeTypeId,
    recipeType,
    machineName,
    baseDurationSeconds,
    previewDurationSeconds,
    setRecipeType,
    setMachineName,
    setBaseDurationSeconds,
    typeConfiguration,
    setTypeConfigurationValue,
    baseInputs,
    baseOutputs,
    inputRateMap,
    outputRateMap,
    utilityRateMap,
    utilityItems,
    categoryOptions,
    resourceSuggestions,
    ...portActions,
    isFixedUtility,
    isUtilityFieldLocked,
    activeModifiers,
    modifiers,
    availableModifiers,
    defaultModifierSet,
    updateActiveModifiers,
    scalingPorts,
  }
}
