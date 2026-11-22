import { multiplyFinite } from '@/common/numeric/finiteArithmetic'
import type { RecipeModifierDefinition, PipelineContext } from '../modifier.types'
import type { Resource } from '@/common/types/resource'

/**
 * Base Chassis Efficiency modifier plugin.
 *
 * Scales all resource amounts (inputs and outputs) and recipe duration by a configurable
 * efficiency multiplier. Can be placed up to 4 times for compounding effects.
 */
export const baseChassisEfficiencyModifier: RecipeModifierDefinition = {
  apiVersion: 2,
  version: 2,
  id: 'base_chassis_efficiency',
  name: 'Base Chassis Efficiency',
  max_placements: 4,
  ui_schema: [
    {
      key: 'efficiency',
      label: 'Efficiency Multiplier',
      type: 'number',
      defaultValue: 1.0,
      min: 0.01,
      max: 100,
    },
  ],
  /**
   * Scale recipe and utility amounts by the configured chassis efficiency.
   * @param ctx - Current recipe and utility ports.
   * @param uiState - Modifier settings containing the efficiency multiplier.
   * @returns The port lists with chassis efficiency applied.
   */
  evaluate: (ctx: PipelineContext, uiState: Record<string, unknown>) => {
    const m = Number(uiState.efficiency) || 1.0
    /**
     * Scale a port amount while retaining its other fields and type.
     * @param r - Port to scale by chassis efficiency.
     * @returns A copy of the port with its scaled amount.
     */
    const mul = <T extends Resource>(r: T): T => ({
      ...r,
      amount: multiplyFinite(r.amount, m, `Chassis ${r.id} amount`),
    })
    return {
      recipeInputs: ctx.recipeInputs.map(mul),
      recipeOutputs: ctx.recipeOutputs.map(mul),
      utilityInputs: ctx.utilityInputs.map(mul),
      utilityOutputs: ctx.utilityOutputs.map(mul),
      durationSeconds: multiplyFinite(ctx.durationSeconds, m, 'Chassis duration'),
    }
  },
}
