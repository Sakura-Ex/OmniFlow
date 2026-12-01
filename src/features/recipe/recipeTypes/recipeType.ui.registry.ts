import type { ComponentType } from 'react'
import type { RecipeTypeTraitEditorProps } from './recipeTypeEditor.types'
import { EnergyHatchesEditor } from './gtElectric/EnergyHatchesEditor'

const editors: Record<string, Record<string, ComponentType<RecipeTypeTraitEditorProps>>> = {
  gt_electric: { energyHatches: EnergyHatchesEditor },
}

/** Resolve a UI extension without exposing it to calculation imports.
 * @param recipeTypeId - Selected recipeType.
 * @param traitKey - Hardware field declared by the recipeType.
 * @returns The registered field editor, if one exists.
 */
export function getRecipeTypeTraitEditor(recipeTypeId: string, traitKey: string) {
  return editors[recipeTypeId]?.[traitKey]
}
