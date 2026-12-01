import { multiplyFinite } from '@/common/numeric/finiteArithmetic'
import type { RecipeModifierDefinition, PipelineContext } from '../modifier.types'

/**
 * Time Multiplier modifier plugin.
 *
 * Scales the recipe duration by a configurable multiplier without affecting resource amounts.
 * Can be placed an effectively unlimited number of times.
 */
export const timeMultiplierModifier: RecipeModifierDefinition = {
  apiVersion: 2,
  version: 2,
  id: 'time_multiplier',
  name: 'Time Multiplier',
  max_placements: Number.MAX_SAFE_INTEGER,
  ui_schema: [
    {
      key: 'multiplier',
      label: 'Time Multiplier',
      type: 'number',
      defaultValue: 1.0,
      min: 0.01,
      max: 1000,
    },
  ],
  /**
   * Scale the current recipe duration by the configured multiplier.
   * @param ctx - Current duration in seconds.
   * @param uiState - Modifier settings containing the duration multiplier.
   * @returns The duration override in seconds.
   */
  evaluate: (ctx: PipelineContext, uiState: Record<string, unknown>) => {
    const m = Number(uiState.multiplier) || 1.0
    return { durationSeconds: multiplyFinite(ctx.durationSeconds, m, 'Time multiplier duration') }
  },
}
