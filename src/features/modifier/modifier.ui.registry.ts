import type { ModifierUI } from './modifier.ui.types'
import { OverclockerCardBody } from './modifiers/gregtech/gtOverclockerCard'
import { ParallelCardBody } from './modifiers/gregtech/gtParallelCard'
import { GtProbabilityOutputCardBody } from './modifiers/gregtech/gtProbabilityOutputCard'

/** Presentation components keyed by their calculation definition ID. */
export const modifierUIRegistry: Readonly<Record<string, ModifierUI>> = {
  gt_overclocker: { icon: 'gauge', renderBody: OverclockerCardBody },
  gt_parallel: { icon: 'layers', renderBody: ParallelCardBody },
  gt_probability_output: { icon: 'dice', renderBody: GtProbabilityOutputCardBody },
  base_chassis_efficiency: { icon: 'settings' },
  chance_output: { icon: 'percent' },
  energy_multiplier: { icon: 'bolt' },
  time_multiplier: { icon: 'clock' },
}
