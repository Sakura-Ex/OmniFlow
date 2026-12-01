import { t } from '@/common/i18n'
import type { CalculationNodeResult } from '@/common/types/api'
import type { ComputedNodePayload, NormalizedResource } from '@/common/types/resource'
import type { UnitSystem } from '@/common/units/UnitSystem'
import { formatProbability } from '@/common/utils/format'
import { portKey } from '@/common/utils/portAddress'
import { portIdentity } from '@/common/utils/ports'
import { buildResourceId } from '@/common/utils/resourceId'
import { resolveCategoryDef } from '@/features/recipe/recipe.endpointNorm'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useCanvasStore } from '../../canvas.store'
import { recipePortPresentation } from '../../recipePortPresentation'

/** Resolve each final port once for its card row and equipment coefficient.
 * @param nodeId - Address of the recipe in the network configuration.
 * @param payload - Computed material and utility ports in their original order.
 * @param throughputs - Verified gross throughput by persistent port ID.
 * @param units - Unit environment used to format this recipe.
 * @returns Display values for each group, retaining the distinction between configured and ordinary ports.
 */
export function useRecipeCardPorts(
  nodeId: string,
  payload: ComputedNodePayload,
  throughputs: CalculationNodeResult['port_throughputs'],
  units: UnitSystem,
) {
  const policies = useCanvasStore(state => state.networkConfiguration.ports)
  const categories = useGlobalResourceTable(state => state.categories)
  const entries = useGlobalResourceTable(state => state.entries)
  const overrides = useGlobalResourceTable(state => state.overrides)
  /** Resolve a port from its authoritative policy and registry entry.
   * @param port - Final resource and its persistent address.
   * @returns Shared values for both port presentations.
   */
  const project = (port: NormalizedResource) => {
    const portId = portIdentity(port)
    const category = port.utility_type ?? port.category
    const definition = resolveCategoryDef(category, categories, overrides)
    const actual = throughputs?.[portId]
    const policy = policies[portKey(nodeId, portId)]
    return {
      port,
      portId,
      category,
      definition,
      actual,
      policy,
      resourceName: entries[buildResourceId(port.category, port.id)]?.displayName || port.id,
      presentation: recipePortPresentation(
        port,
        payload,
        actual,
        units,
        definition,
        policy?.semantics,
      ),
      probabilityLabel: t('recipeDisplay.probability', {
        value: formatProbability(port.probability ?? 1),
      }),
      /** Supply and boundary quantities always use flow rate units.
       * @param amount - Canonical flow amount for this port.
       * @returns Rate formatted independently of the policy's quantity semantics.
       */
      formatRate: (amount: number) =>
        recipePortPresentation(port, payload, amount, units, definition).rateValue,
    }
  }
  return {
    inputs: payload.recipe_inputs.map(project),
    outputs: payload.recipe_outputs.map(project),
    utilityInputs: payload.utility_inputs.map(project),
    utilityOutputs: payload.utility_outputs.map(project),
  }
}

/** Resolved information shared by a card row and its equipment coefficient. */
export type RecipeCardPort = ReturnType<typeof useRecipeCardPorts>['inputs'][number]
