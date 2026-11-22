import { classNames } from '@/common/components/classNames'
import { t } from '@/common/i18n'
import type { Resource } from '@/common/types/resource'
import { ResourceDefinitionList } from '@/features/resource-registry/components/ResourceDefinitionList'
import {
  RECIPE_INPUT_COLUMNS,
  RECIPE_OUTPUT_COLUMNS,
} from '@/features/resource-registry/components/ResourceDefinitionRow.config'
import editorStyles from './RecipeSettings.module.css'
import layoutStyles from './RecipeEditor.module.css'

/** Inputs required to render the recipe's base resource columns. */
type RecipePortSectionsProps = {
  inputs: Resource[]
  outputs: Resource[]
  inputRateMap: Map<string, number>
  outputRateMap: Map<string, number>
  suggestions: string[]
  categoryOptions: { id: string; displayName: string }[]
  onUpdateInput: (index: number, patch: Partial<Resource>) => void
  onUpdateOutput: (index: number, patch: Partial<Resource>) => void
  onAddInput: () => void
  onAddOutput: () => void
  onRemoveInput: (index: number) => void
  onRemoveOutput: (index: number) => void
  onToggleInputRouting: (index: number) => void
  onToggleOutputRouting: (index: number) => void
}

/**
 * Render the recipe's editable input and output resource panels.
 * @param props - Port fields, calculated rates and resource editing actions.
 * @returns The left resource-column stack.
 */
export function RecipePortSections(props: RecipePortSectionsProps) {
  const {
    inputs,
    outputs,
    inputRateMap,
    outputRateMap,
    suggestions,
    categoryOptions,
    onUpdateInput,
    onUpdateOutput,
    onAddInput,
    onAddOutput,
    onRemoveInput,
    onRemoveOutput,
    onToggleInputRouting,
    onToggleOutputRouting,
  } = props
  return (
    <div className={layoutStyles.settingsStack}>
      <section
        className={classNames(
          editorStyles['recipe-settings__column'],
          layoutStyles.settingsSection,
        )}
        aria-label={t('canvas.inputs')}
      >
        <h4>{t('canvas.inputs')}</h4>
        <ResourceDefinitionList<Resource>
          items={inputs}
          columns={RECIPE_INPUT_COLUMNS}
          emptyMessage={t('canvas.no_input_resources')}
          addLabel={t('canvas.add_input')}
          onUpdateItem={onUpdateInput}
          onAddItem={onAddInput}
          onRemoveItem={onRemoveInput}
          onToggleRoutingItem={onToggleInputRouting}
          rateMap={inputRateMap}
          suggestions={suggestions}
          categoryOptions={categoryOptions}
          probabilityLabel={t('canvas.consumption_probability')}
        />
      </section>

      <section
        className={classNames(
          editorStyles['recipe-settings__column'],
          layoutStyles.settingsSection,
        )}
        aria-label={t('canvas.outputs')}
      >
        <h4>{t('canvas.outputs')}</h4>
        <ResourceDefinitionList<Resource>
          items={outputs}
          columns={RECIPE_OUTPUT_COLUMNS}
          emptyMessage={t('canvas.no_output_resources')}
          addLabel={t('canvas.add_output')}
          onUpdateItem={onUpdateOutput}
          onAddItem={onAddOutput}
          onRemoveItem={onRemoveOutput}
          onToggleRoutingItem={onToggleOutputRouting}
          rateMap={outputRateMap}
          suggestions={suggestions}
          categoryOptions={categoryOptions}
          probabilityLabel={t('canvas.production_probability')}
        />
      </section>
    </div>
  )
}
