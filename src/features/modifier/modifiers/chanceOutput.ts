import { multiplyFinite } from '@/common/numeric/finiteArithmetic'
import type { RecipeModifierDefinition, PipelineContext } from '../modifier.types'
import type { Resource } from '@/common/types/resource'

/**
 * Chance Output modifier plugin.
 *
 * Applies a probability factor (0–1) to a specific output resource's amount.
 * When no target resource ID is specified, the probability applies to all outputs.
 * Can be placed up to 4 times for targeting different outputs.
 */
export const chanceOutputModifier: RecipeModifierDefinition = {
  apiVersion: 2,
  version: 2,
  id: 'chance_output',
  name: 'Chance Output',
  max_placements: 4,
  ui_schema: [
    {
      key: 'targetResourceId',
      label: 'Target Output ID',
      type: 'select',
      options: [],
      defaultValue: '',
    },
    {
      key: 'probability',
      label: 'Probability (0-1)',
      type: 'number',
      defaultValue: 1,
      min: 0,
      max: 1,
    },
  ],
  /**
   * Adjust output amounts to expected values for one resource or all outputs.
   * @param ctx - Modifier state containing the current outputs.
   * @param uiState - Probability and optional resource ID selected for this instance.
   * @returns The affected output lists.
   */
  evaluate: (ctx: PipelineContext, uiState: Record<string, unknown>) => {
    const prob = Number(uiState.probability)
    const normalizedProb = Number.isFinite(prob) ? Math.max(0, Math.min(1, prob)) : 1
    const raw = uiState.targetResourceId
    const targetId =
      typeof raw === 'string'
        ? raw
        : typeof raw === 'number'
          ? raw === 0 || Number.isNaN(raw)
            ? ''
            : String(raw)
          : ''

    /**
     * Scale matching outputs by the clamped probability.
     * @param arr - Recipe or utility output list.
     * @returns Copies with expected amounts for the selected outputs.
     */
    const scaleOutputs = <T extends Resource>(arr: readonly T[]): T[] =>
      arr.map(r => {
        if (targetId && r.id !== targetId) return { ...r }
        return { ...r, amount: multiplyFinite(r.amount, normalizedProb, `Chance ${r.id} amount`) }
      })

    return {
      recipeOutputs: scaleOutputs(ctx.recipeOutputs),
      utilityOutputs: scaleOutputs(ctx.utilityOutputs),
    }
  },
}
