import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { useTranslation } from '@/common/i18n'
import { toggleRouting } from '@/common/utils/routing'
import { generateId } from '@/common/utils/id'
import { DEFAULT_RESOURCE_CATEGORY } from '@/common/utils/resourceId'
import { useCallback, useMemo } from 'react'
import { useFormContext } from 'react-hook-form'
import type { UseFieldArrayReturn } from 'react-hook-form'
import type { RecipeFormData } from '@/features/recipe/components/RecipeEditor'
import type { ActiveModifier } from '@/common/types/recipe'
import type { Resource } from '@/common/types/resource'
import { listModifiers } from '@/features/modifier/modifier.registry'
import { modifierPlacementIssue } from '@/features/modifier/modifier.validation'
import { getRecipeTypeDefinition, getUtilityDefForResource } from '@/data/recipeTypes'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'

/** Form arrays and calculated previews supplied by the owning recipe editor. */
export type RecipeSettingsProps = {
  inputFields: UseFieldArrayReturn<RecipeFormData, 'base_inputs', 'id'>
  outputFields: UseFieldArrayReturn<RecipeFormData, 'base_outputs', 'id'>
  utilityInputFields: UseFieldArrayReturn<RecipeFormData, 'base_utility_inputs', 'id'>
  utilityOutputFields: UseFieldArrayReturn<RecipeFormData, 'base_utility_outputs', 'id'>
  onRecipeTypeChange?: (nextId: string) => void
  previewDurationSeconds: number
  previewInputRates: Resource[]
  previewOutputRates: Resource[]
}

/** A port group whose scaling mode may be edited in advanced settings. */
export type RecipeScalingGroup =
  'base_inputs' | 'base_outputs' | 'base_utility_inputs' | 'base_utility_outputs'

/** A display row retaining its original resource and position in the owning form array. */
export type UtilityItem = Resource & {
  is_utility_output: boolean
  sourceResource: Resource
  sourceIndex: number
}

/**
 * Build a resource patch while applying the category's time-base default.
 * @param current - Current form resource.
 * @param patch - User edits for the resource.
 * @param categories - Registered category definitions.
 * @param applyCategoryDefault - Whether a category change applies its preferred time base.
 * @returns The merged resource, including a preferred time base on category change.
 */
function mergeResource(
  current: Resource,
  patch: Partial<Resource>,
  categories: ReturnType<typeof useGlobalResourceTable.getState>['categories'],
  applyCategoryDefault = true,
): Resource {
  const merged = { ...current, ...patch }
  if (applyCategoryDefault && patch.category && patch.category !== current.category) {
    const preferred = categories[patch.category]?.preferred_time_base
    if (preferred) merged.time_base = preferred
  }
  return merged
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
  const {
    inputFields,
    outputFields,
    utilityInputFields,
    utilityOutputFields,
    onRecipeTypeChange,
    previewDurationSeconds,
    previewInputRates,
    previewOutputRates,
  } = props
  const { locale } = useTranslation()
  const { watch, setValue, getValues } = useFormContext<RecipeFormData>()
  const resourceIndex = useGlobalResourceTable(state => state.entries)
  const registryCategories = useGlobalResourceTable(state => state.categories)

  const recipeTypeId = watch('recipe_type_id')
  const recipeType = getRecipeTypeDefinition(recipeTypeId)
  const machineName = watch('machine_name')
  const baseDurationSeconds = watch('base_duration_seconds')
  const baseInputs = watch('base_inputs') ?? []
  const baseOutputs = watch('base_outputs') ?? []
  const watchedUtilityInputs = watch('base_utility_inputs')
  const watchedUtilityOutputs = watch('base_utility_outputs')
  const watchedActiveModifiers = watch('active_modifiers')
  const baseUtilityInputs = useMemo(() => watchedUtilityInputs ?? [], [watchedUtilityInputs])
  const baseUtilityOutputs = useMemo(() => watchedUtilityOutputs ?? [], [watchedUtilityOutputs])
  const activeModifiers = useMemo(() => watchedActiveModifiers ?? [], [watchedActiveModifiers])
  const typeConfiguration = watch('recipe_type_configuration') as
    Record<string, unknown> | undefined
  const modifiers = useMemo(() => listModifiers(), [])

  const emptyResource = useCallback(
    (): Resource => ({
      category: DEFAULT_RESOURCE_CATEGORY,
      id: '',
      amount: 1,
      time_base: 'per_cycle',
      routing_mode: 'wired',
      routing_locked: false,
      _uid: generateId(),
      portId: generateId(),
    }),
    [],
  )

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

  const setRecipeType = useCallback(
    (nextId: string) => {
      if (onRecipeTypeChange) onRecipeTypeChange(nextId)
      else setValue('recipe_type_id', nextId)
    },
    [onRecipeTypeChange, setValue],
  )
  const setMachineName = useCallback((value: string) => setValue('machine_name', value), [setValue])
  const setBaseDurationSeconds = useCallback(
    (value: number) => setValue('base_duration_seconds', value),
    [setValue],
  )

  const handleUpdateInput = useCallback(
    (index: number, patch: Partial<Resource>) => {
      const current = getValues('base_inputs')[index]
      if (current) inputFields.update(index, mergeResource(current, patch, registryCategories))
    },
    [inputFields, registryCategories, getValues],
  )
  const handleUpdateOutput = useCallback(
    (index: number, patch: Partial<Resource>) => {
      const current = getValues('base_outputs')[index]
      if (current) {
        outputFields.update(index, mergeResource(current, patch, registryCategories, false))
      }
    },
    [outputFields, registryCategories, getValues],
  )
  const handleAddInput = useCallback(
    () => inputFields.append(emptyResource()),
    [emptyResource, inputFields],
  )
  const handleAddOutput = useCallback(
    () => outputFields.append(emptyResource()),
    [emptyResource, outputFields],
  )
  const handleRemoveInput = useCallback((index: number) => inputFields.remove(index), [inputFields])
  const handleRemoveOutput = useCallback(
    (index: number) => outputFields.remove(index),
    [outputFields],
  )
  const handleToggleInputRouting = useCallback(
    (index: number) => {
      const current = getValues('base_inputs')[index]
      if (!current || current.routing_locked) return
      inputFields.update(index, toggleRouting(current))
    },
    [inputFields, getValues],
  )
  const handleToggleOutputRouting = useCallback(
    (index: number) => {
      const current = getValues('base_outputs')[index]
      if (!current || current.routing_locked) return
      outputFields.update(index, toggleRouting(current))
    },
    [outputFields, getValues],
  )

  const handleUpdateUtility = useCallback(
    (index: number, patch: Partial<Resource>) => {
      const inputs = getValues('base_utility_inputs')
      if (index < inputs.length) {
        const current = inputs[index]
        if (current)
          utilityInputFields.update(index, mergeResource(current, patch, registryCategories))
        return
      }
      const outputIndex = index - inputs.length
      const current = getValues('base_utility_outputs')[outputIndex]
      if (current)
        utilityOutputFields.update(outputIndex, mergeResource(current, patch, registryCategories))
    },
    [getValues, registryCategories, utilityInputFields, utilityOutputFields],
  )
  const handleAddUtilityInput = useCallback(() => {
    utilityInputFields.append(emptyResource())
  }, [emptyResource, utilityInputFields])
  const handleRemoveUtility = useCallback(
    (index: number) => {
      const inputCount = getValues('base_utility_inputs').length
      if (index < inputCount) utilityInputFields.remove(index)
      else utilityOutputFields.remove(index - inputCount)
    },
    [getValues, utilityInputFields, utilityOutputFields],
  )
  const handleToggleUtilityRouting = useCallback(
    (index: number) => {
      const inputCount = getValues('base_utility_inputs').length
      if (index < inputCount) {
        const current = getValues('base_utility_inputs')[index]
        if (current && !current.routing_locked)
          utilityInputFields.update(index, toggleRouting(current))
        return
      }
      const outputIndex = index - inputCount
      const current = getValues('base_utility_outputs')[outputIndex]
      if (current && !current.routing_locked) {
        utilityOutputFields.update(outputIndex, toggleRouting(current))
      }
    },
    [getValues, utilityInputFields, utilityOutputFields],
  )
  const handleToggleUtilityIO = useCallback(
    (item: UtilityItem) => {
      const { sourceResource, sourceIndex } = item
      if (item.is_utility_output) {
        utilityOutputFields.remove(sourceIndex)
        utilityInputFields.append({ ...sourceResource })
      } else {
        utilityInputFields.remove(sourceIndex)
        utilityOutputFields.append({ ...sourceResource })
      }
    },
    [utilityInputFields, utilityOutputFields],
  )

  const isFixedUtility = useCallback(
    (port: Resource) => Boolean(getUtilityDefForResource(port, recipeTypeId)),
    [recipeTypeId],
  )
  const isUtilityFieldLocked = useCallback(
    (port: Resource, key: keyof Resource) => {
      const definition = getUtilityDefForResource(port, recipeTypeId)
      return Boolean(definition && !definition.editable_fields?.some(field => field === key))
    },
    [recipeTypeId],
  )

  const updateActiveModifiers = useCallback(
    (update: (current: ActiveModifier[]) => ActiveModifier[]) => {
      const current = getValues('active_modifiers') ?? []
      setValue('active_modifiers', update(current))
    },
    [getValues, setValue],
  )
  const setTypeConfigurationValue = useCallback(
    (key: string, value: unknown) => {
      const current = getValues('recipe_type_configuration') ?? {}
      setValue('recipe_type_configuration', { ...current, [key]: value })
    },
    [getValues, setValue],
  )
  const setPortScaling = useCallback(
    (group: RecipeScalingGroup, index: number, value: Resource['scaling']) => {
      const current = getValues(group)
      setValue(
        group,
        current.map((item, itemIndex) =>
          itemIndex === index ? { ...item, scaling: value } : item,
        ),
        { shouldDirty: true },
      )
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
    handleUpdateInput,
    handleUpdateOutput,
    handleAddInput,
    handleAddOutput,
    handleRemoveInput,
    handleRemoveOutput,
    handleToggleInputRouting,
    handleToggleOutputRouting,
    handleUpdateUtility,
    handleAddUtilityInput,
    handleRemoveUtility,
    handleToggleUtilityRouting,
    handleToggleUtilityIO,
    isFixedUtility,
    isUtilityFieldLocked,
    activeModifiers,
    modifiers,
    availableModifiers,
    defaultModifierSet,
    updateActiveModifiers,
    scalingPorts,
    setPortScaling,
  }
}
