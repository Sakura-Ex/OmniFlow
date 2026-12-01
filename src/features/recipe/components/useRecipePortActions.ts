import { useCallback } from 'react'
import { useFormContext, type UseFieldArrayReturn } from 'react-hook-form'
import { toggleRouting } from '@/common/utils/routing'
import { generateId } from '@/common/utils/id'
import { DEFAULT_RESOURCE_CATEGORY } from '@/common/utils/resourceId'
import type { Resource } from '@/common/types/resource'
import type { RecipeFormData } from './RecipeEditor'
import type { useGlobalResourceTable } from '@/features/resource-registry/registry.store'

/** Field arrays owned by the recipe editor and mutated by the port actions. */
export type RecipePortFields = {
  inputFields: UseFieldArrayReturn<RecipeFormData, 'base_inputs'>
  outputFields: UseFieldArrayReturn<RecipeFormData, 'base_outputs'>
  utilityInputFields: UseFieldArrayReturn<RecipeFormData, 'base_utility_inputs'>
  utilityOutputFields: UseFieldArrayReturn<RecipeFormData, 'base_utility_outputs'>
}

/** Registry data used to apply category time-base defaults. */
type RegistryCategories = ReturnType<typeof useGlobalResourceTable.getState>['categories']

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
  categories: RegistryCategories,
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
 * Edit the recipe draft's four port groups through the owning form arrays.
 * @param fields - Field arrays supplied by the recipe editor.
 * @param registryCategories - Current category defaults for new resource categories.
 * @returns Port editing, routing, direction and scaling actions.
 */
export function useRecipePortActions(
  fields: RecipePortFields,
  registryCategories: RegistryCategories,
) {
  const { inputFields, outputFields, utilityInputFields, utilityOutputFields } = fields
  const { getValues, setValue } = useFormContext<RecipeFormData>()

  /** Create a wired draft port with one unit per cycle and an empty resource ID. */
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

  /** Merge a change into an existing input using the registry category defaults. */
  const handleUpdateInput = useCallback(
    (index: number, patch: Partial<Resource>) => {
      const current = getValues('base_inputs')[index]
      if (current) inputFields.update(index, mergeResource(current, patch, registryCategories))
    },
    [inputFields, registryCategories, getValues],
  )
  /** Merge a change into the output at the given form index. */
  const handleUpdateOutput = useCallback(
    (index: number, patch: Partial<Resource>) => {
      const current = getValues('base_outputs')[index]
      if (current) {
        outputFields.update(index, mergeResource(current, patch, registryCategories, false))
      }
    },
    [outputFields, registryCategories, getValues],
  )
  /** Append a fresh per-cycle input to the draft. */
  const handleAddInput = useCallback(
    () => inputFields.append(emptyResource()),
    [emptyResource, inputFields],
  )
  /** Append a fresh per-cycle output to the draft. */
  const handleAddOutput = useCallback(
    () => outputFields.append(emptyResource()),
    [emptyResource, outputFields],
  )
  /** Remove the input at its current form index. */
  const handleRemoveInput = useCallback((index: number) => inputFields.remove(index), [inputFields])
  /** Remove the output at its current form index. */
  const handleRemoveOutput = useCallback(
    (index: number) => outputFields.remove(index),
    [outputFields],
  )
  /** Switch the selected input’s routing mode if routing is editable. */
  const handleToggleInputRouting = useCallback(
    (index: number) => {
      const current = getValues('base_inputs')[index]
      if (!current || current.routing_locked) return
      inputFields.update(index, toggleRouting(current))
    },
    [inputFields, getValues],
  )
  /** Switch the selected output’s routing mode if routing is editable. */
  const handleToggleOutputRouting = useCallback(
    (index: number) => {
      const current = getValues('base_outputs')[index]
      if (!current || current.routing_locked) return
      outputFields.update(index, toggleRouting(current))
    },
    [outputFields, getValues],
  )

  /** Update a utility by its position in the combined list of inputs followed by outputs. */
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
  /** Append a fresh utility input to the draft. */
  const handleAddUtilityInput = useCallback(() => {
    utilityInputFields.append(emptyResource())
  }, [emptyResource, utilityInputFields])
  /** Remove the utility at its combined input-then-output index. */
  const handleRemoveUtility = useCallback(
    (index: number) => {
      const inputCount = getValues('base_utility_inputs').length
      if (index < inputCount) utilityInputFields.remove(index)
      else utilityOutputFields.remove(index - inputCount)
    },
    [getValues, utilityInputFields, utilityOutputFields],
  )
  /** Switch the routing mode of an unlocked utility at its combined list index. */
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
  /** Move the utility to the opposite direction, retaining its resource settings. */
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

  /** Set the scaling rule for a single draft port in the selected resource group. */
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

  return {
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
    setPortScaling,
  }
}
