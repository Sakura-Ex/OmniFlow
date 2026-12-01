import { RecipeCoreSettings } from './RecipeCoreSettings'
import { RecipeModifierSection } from './RecipeModifierSection'
import { RecipePortSections } from './RecipePortSections'
import {
  useRecipeSettingsController,
  type RecipeSettingsProps,
} from './useRecipeSettingsController'
import layoutStyles from './RecipeEditor.module.css'

/**
 * Main settings panel for the recipe editor.
 * Coordinates the resource columns, machine properties and modifier sequence while
 * the private controller owns form projections and mutations.
 * @param props - Component props supplied by the recipe editor.
 * @returns Rendered layout for the recipe settings UI.
 */
export function RecipeSettings(props: RecipeSettingsProps) {
  const controller = useRecipeSettingsController(props)

  return (
    <div className={layoutStyles.settingsLayout}>
      <RecipePortSections
        inputs={controller.baseInputs}
        outputs={controller.baseOutputs}
        inputRateMap={controller.inputRateMap}
        outputRateMap={controller.outputRateMap}
        suggestions={controller.resourceSuggestions}
        categoryOptions={controller.categoryOptions}
        onUpdateInput={controller.handleUpdateInput}
        onUpdateOutput={controller.handleUpdateOutput}
        onAddInput={controller.handleAddInput}
        onAddOutput={controller.handleAddOutput}
        onRemoveInput={controller.handleRemoveInput}
        onRemoveOutput={controller.handleRemoveOutput}
        onToggleInputRouting={controller.handleToggleInputRouting}
        onToggleOutputRouting={controller.handleToggleOutputRouting}
      />
      <div className={layoutStyles.settingsStack}>
        <RecipeCoreSettings
          recipeTypeId={controller.recipeTypeId}
          recipeType={controller.recipeType}
          typeConfiguration={controller.typeConfiguration}
          machineName={controller.machineName}
          baseDurationSeconds={controller.baseDurationSeconds}
          previewDurationSeconds={controller.previewDurationSeconds}
          utilityItems={controller.utilityItems}
          utilityRateMap={controller.utilityRateMap}
          categoryOptions={controller.categoryOptions}
          scalingPorts={controller.scalingPorts}
          onRecipeTypeChange={controller.setRecipeType}
          onMachineNameChange={controller.setMachineName}
          onBaseDurationChange={controller.setBaseDurationSeconds}
          onTypeConfigurationChange={controller.setTypeConfigurationValue}
          onUpdateUtility={controller.handleUpdateUtility}
          onAddUtility={controller.handleAddUtilityInput}
          onRemoveUtility={controller.handleRemoveUtility}
          onToggleUtilityRouting={controller.handleToggleUtilityRouting}
          onToggleUtilityIO={controller.handleToggleUtilityIO}
          isFixedUtility={controller.isFixedUtility}
          isUtilityFieldLocked={controller.isUtilityFieldLocked}
          onPortScalingChange={controller.setPortScaling}
        />
        <RecipeModifierSection
          activeModifiers={controller.activeModifiers}
          modifiers={controller.modifiers}
          availableModifiers={controller.availableModifiers}
          defaultModifierSet={controller.defaultModifierSet}
          recipeTypeId={controller.recipeTypeId}
          recipeInputs={controller.baseInputs}
          recipeOutputs={controller.baseOutputs}
          typeConfiguration={controller.typeConfiguration}
          onChange={controller.updateActiveModifiers}
        />
      </div>
    </div>
  )
}
