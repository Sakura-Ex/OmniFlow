import { useCallback, useMemo, useState } from 'react'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { inspectResourceNetworks } from '@/features/calculation/networkOverview'
import { portKey } from '@/features/calculation/topology'

/** Derive inspection and highlights from the current document while the panel is open.
 * @returns A port-addressed inspector with synchronous current-network membership.
 */
export function useNetworkInspection() {
  const [address, setAddress] = useState<string | null>(null)
  const open = useCallback((nodeId: string, portId: string) => setAddress(portKey(nodeId, portId)), [])
  const close = useCallback(() => setAddress(null), [])
  const nodes = useCanvasStore(state => state.nodes), edges = useCanvasStore(state => state.edges)
  const configuration = useCanvasStore(state => state.networkConfiguration), groups = useCanvasStore(state => state.groups)
  const recipes = useRecipeStore(state => state.recipes), environment = useSettingsStore(state => state.units)
  const overview = useMemo(() => address === null ? null : inspectResourceNetworks({ nodes, edges, recipes, environment, configuration }, groups), [address, nodes, edges, recipes, environment, configuration, groups])
  const network = address ? overview?.networkByPort.get(address) : undefined
  return { address, overview, network, environment,
    nodeIds: new Set(network?.nodeIds), edgeIds: new Set(network?.edgeIds),
    open, close,
  }
}
