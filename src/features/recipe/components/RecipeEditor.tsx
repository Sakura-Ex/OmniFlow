import { classNames } from '@/common/components/classNames'
import { captureRecipeTypeUtilityOverrides } from '@/features/modifier/recipeTypeUtilities'
import { useTranslation } from '@/common/i18n'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { useEditorDraft } from '@/common/components/EditorDraftContext'
import { documentKey } from '@/common/utils/saveBaseline'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useMemo, useState } from 'react'
import { useForm, useFieldArray, FormProvider, useWatch } from 'react-hook-form'
import type { RecipeNodeData, ActiveModifier } from '@/common/types/recipe'
import type { Resource } from '@/common/types/resource'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { RecipeSettings } from '@/features/recipe/components/RecipeSettings'
import { previewModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { ensureRecipeDataShape } from '@/features/modifier/modifier.normalize'
import { changeRecipeType } from '@/features/modifier/recipeTypeTransition'
import styles from './RecipeEditor.module.css'

/** Form data shape for the recipe editor modal. */
export type RecipeFormData = {
  machine_name: string
  base_duration_seconds: number
  base_inputs: Resource[]
  base_outputs: Resource[]
  base_utility_inputs: Resource[]
  base_utility_outputs: Resource[]
  recipe_type_id: string
  recipe_type_parameters: Record<string, unknown>
  active_modifiers: ActiveModifier[]
  recipe_type_configuration: Record<string, unknown>
}

/** The node target for the recipe editor. */
type EditorTarget = {
  id: string
  data: RecipeNodeData
}

/** Props for the reusable recipe editing surface. */
type RecipeEditorProps = {
  node: EditorTarget | null
  presentation?: 'sidebar' | 'window'
  onClose: () => void
  onSave: (id: string, data: RecipeNodeData) => { ok: boolean } | undefined
}

/**
 * Build default form values from a node target and optional stored recipe data.
 * @param node - The editor target, or null.
 * @param stored - Optional stored recipe data to merge defaults from.
 * @returns A complete `RecipeFormData` with sensible defaults.
 */
function buildFormDefaults(node: EditorTarget | null, stored?: RecipeNodeData): RecipeFormData {
  if (!node && !stored) {
    return {
      machine_name: '',
      base_duration_seconds: 0,
      base_inputs: [],
      base_outputs: [],
      base_utility_inputs: [],
      base_utility_outputs: [],
      recipe_type_id: 'custom_generic',
      recipe_type_parameters: {},
      active_modifiers: [],
      recipe_type_configuration: {},
    }
  }

  const source = ensureRecipeDataShape(stored ?? node!.data)
  return {
    machine_name: source.machine_name ?? '',
    base_duration_seconds: source.base_duration_seconds,
    base_inputs: source.base_inputs.map(item => ({ ...item })),
    base_outputs: source.base_outputs.map(item => ({ ...item })),
    base_utility_inputs: source.base_utility_inputs.map(item => ({ ...item })),
    base_utility_outputs: source.base_utility_outputs.map(item => ({ ...item })),
    recipe_type_id: source.recipe_type_id,
    recipe_type_parameters: source.recipe_type_parameters,
    active_modifiers: source.active_modifiers.map(m => ({ ...m })),
    recipe_type_configuration: { ...source.recipe_type_configuration },
  }
}

/**
 * Edit recipe configuration inside the workspace properties panel.
 * Provides a full form with machine settings, resource I/O, modifier slots and real-time preview.
 *
 * @param root0 - Component props.
 * @param root0.node - The node target to edit, or null.
 * @param root0.presentation - Original window layout or compact sidebar layout.
 * @param root0.onClose - Request to leave the editor through its container's draft guard.
 * @param root0.onSave - Save the assembled recipe synchronously. Return `{ ok: false }` to retain the draft.
 * @returns Embedded recipe editor, or null when no target exists.
 */
export function RecipeEditor({
  node,
  onClose,
  onSave,
  presentation = 'sidebar',
}: RecipeEditorProps) {
  const { t } = useTranslation()
  const storedRecipe = useRecipeStore(state => state.recipes[node?.id ?? ''])

  const methods = useForm<RecipeFormData>({
    defaultValues: buildFormDefaults(node, storedRecipe),
  })
  const { reset, handleSubmit, getValues } = methods
  const [baseline, setBaseline] = useState(() => buildFormDefaults(node, storedRecipe))
  const [error, setError] = useState<string | null>(null)
  const formValues = useWatch({ control: methods.control })

  const inputFields = useFieldArray({ control: methods.control, name: 'base_inputs' })
  const outputFields = useFieldArray({ control: methods.control, name: 'base_outputs' })
  const utilityInputFields = useFieldArray({
    control: methods.control,
    name: 'base_utility_inputs',
  })
  const utilityOutputFields = useFieldArray({
    control: methods.control,
    name: 'base_utility_outputs',
  })

  const normalized = node ? ensureRecipeDataShape(node.data) : undefined
  const metadata = useMemo(
    () => (normalized?.metadata ? { ...normalized.metadata } : {}),
    [normalized],
  )

  /**
   * Apply recipe-type defaults while preserving draft utility overrides.
   * @param nextRecipeTypeId - ID of the recipe type to activate.
   */
  const handleRecipeTypeChange = (nextRecipeTypeId: string) => {
    if (!node || !normalized) return
    const changed = changeRecipeType(
      captureRecipeTypeUtilityOverrides({ ...normalized, ...getValues() }),
      nextRecipeTypeId,
    )
    reset(buildFormDefaults({ id: node.id, data: changed }))
  }

  const watchedRecipeTypeParameters = useWatch({
    control: methods.control,
    name: 'recipe_type_parameters',
  })
  const watchedRecipeTypeId = useWatch({ control: methods.control, name: 'recipe_type_id' })
  const watchedMachineName = useWatch({ control: methods.control, name: 'machine_name' })
  const watchedBaseDuration = useWatch({ control: methods.control, name: 'base_duration_seconds' })
  const watchedBaseInputs = useWatch({ control: methods.control, name: 'base_inputs' })
  const watchedBaseOutputs = useWatch({ control: methods.control, name: 'base_outputs' })
  const watchedBaseUtilityInputs = useWatch({
    control: methods.control,
    name: 'base_utility_inputs',
  })
  const watchedBaseUtilityOutputs = useWatch({
    control: methods.control,
    name: 'base_utility_outputs',
  })
  const watchedActiveModifiers = useWatch({ control: methods.control, name: 'active_modifiers' })
  const watchedTypeConfiguration = useWatch({
    control: methods.control,
    name: 'recipe_type_configuration',
  })

  const liveData = useMemo(() => {
    if (!node) return null
    return captureRecipeTypeUtilityOverrides({
      ...node.data,
      machine_name: (watchedMachineName || '').trim() || 'Custom Machine',
      recipe_type_id: watchedRecipeTypeId,
      recipe_type_parameters: watchedRecipeTypeParameters,
      metadata,
      base_inputs: watchedBaseInputs,
      base_outputs: watchedBaseOutputs,
      base_utility_inputs: watchedBaseUtilityInputs,
      base_utility_outputs: watchedBaseUtilityOutputs,
      base_duration_seconds: watchedBaseDuration || 0,
      duration_seconds: watchedBaseDuration || 0,
      active_modifiers: watchedActiveModifiers,
      recipe_type_configuration: watchedTypeConfiguration,
    })
  }, [
    node,
    watchedRecipeTypeId,
    watchedRecipeTypeParameters,
    watchedMachineName,
    watchedBaseDuration,
    watchedBaseInputs,
    watchedBaseOutputs,
    watchedBaseUtilityInputs,
    watchedBaseUtilityOutputs,
    watchedActiveModifiers,
    watchedTypeConfiguration,
    metadata,
  ])

  const environment = useSettingsStore(s => s.units)
  const livePayload = useMemo(() => {
    if (!liveData) return null
    return previewModifierPipeline(liveData, environment)
  }, [liveData, environment])

  const allInputRates = useMemo(
    () =>
      livePayload
        ? ([...livePayload.recipe_inputs, ...livePayload.utility_inputs] as Resource[])
        : [],
    [livePayload],
  )
  const allOutputRates = useMemo(
    () =>
      livePayload
        ? ([...livePayload.recipe_outputs, ...livePayload.utility_outputs] as Resource[])
        : [],
    [livePayload],
  )

  /**
   * Assemble and validate the recipe before saving it through the editor.
   * @param formData - Current recipe form values.
   * @returns Whether the recipe was saved.
   */
  const onSubmit = (formData: RecipeFormData) => {
    if (!node) return false

    const assembled: RecipeNodeData = captureRecipeTypeUtilityOverrides({
      ...node.data,
      machine_name: formData.machine_name.trim() || 'Custom Machine',
      recipe_type_id: formData.recipe_type_id,
      recipe_type_parameters: formData.recipe_type_parameters,
      metadata,
      base_inputs: formData.base_inputs,
      base_outputs: formData.base_outputs,
      base_utility_inputs: formData.base_utility_inputs,
      base_utility_outputs: formData.base_utility_outputs,
      base_duration_seconds: formData.base_duration_seconds || 0,
      duration_seconds: formData.base_duration_seconds || 0,
      active_modifiers: formData.active_modifiers,
      recipe_type_configuration: formData.recipe_type_configuration,
    })

    const preview = previewModifierPipeline(assembled, environment)
    if (!preview.trace.length && !preview.eligibility.eligible) {
      setError(preview.eligibility.reasons.map(reason => translateDiagnostic(reason)).join('; '))
      return false
    }
    const result = onSave(node.id, assembled)
    if (result && !result.ok) return false
    setBaseline(formData)
    reset(formData)
    setError(null)
    return true
  }

  /**
   * Run form validation before attempting to save the current recipe.
   * @returns Whether validation and save both succeeded.
   */
  const save = async () => {
    let saved = false
    await handleSubmit(values => {
      saved = onSubmit(values)
    })()
    return saved
  }
  useEditorDraft({
    dirty: documentKey(formValues) !== documentKey(baseline),
    save,
    /** Reset the recipe form to its saved baseline and clear its error. */
    discard: () => {
      reset(baseline)
      setError(null)
    },
  })

  if (!node) return null

  return (
    <section
      data-recipe-layout={presentation}
      className={classNames(styles.editor, presentation === 'window' && styles.window)}
      aria-label={t('editor.editRecipe')}
    >
      <div className={styles['recipe-editor__body']}>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <FormProvider {...methods}>
          <RecipeSettings
            inputFields={inputFields}
            outputFields={outputFields}
            utilityInputFields={utilityInputFields}
            utilityOutputFields={utilityOutputFields}
            onRecipeTypeChange={handleRecipeTypeChange}
            previewDurationSeconds={livePayload?.duration_seconds ?? watchedBaseDuration ?? 0}
            previewInputRates={allInputRates}
            previewOutputRates={allOutputRates}
          />
        </FormProvider>
      </div>

      <footer className={styles['recipe-editor__footer']}>
        <button type="button" className={styles['recipe-editor__btn']} onClick={onClose}>
          {t('editor.cancel')}
        </button>
        <button
          type="button"
          className={classNames(
            styles['recipe-editor__btn'],
            styles['recipe-editor__btn--primary'],
          )}
          onClick={() => {
            void save()
          }}
        >
          {t('editor.saveRecipe')}
        </button>
      </footer>
    </section>
  )
}
