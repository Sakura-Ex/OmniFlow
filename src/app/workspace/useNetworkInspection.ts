import { useCallback, useMemo, useState } from 'react'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { selectNonGeometryNodes } from '@/features/canvas/flowNodeAdapter'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { inspectResourceNetworks } from '@/features/calculation/networkOverview'
import { portKey } from '@/common/utils/portAddress'

const EMPTY_IDS = new Set<string>()

/** Derive inspection and highlights from the current document while the panel is open.
 * @returns A port-addressed inspector with synchronous current-network membership.
 */
export function useNetworkInspection() {
  const [address, setAddress] = useState<string | null>(null)
  /**
   * Inspect the resource network connected to a canvas port.
   * @param nodeId - Canvas node identifier.
   * @param portId - Port identifier within the node.
   */
  const open = useCallback(
    (nodeId: string, portId: string) => setAddress(portKey(nodeId, portId)),
    [],
  )
  /** Clear the active network inspection and its canvas highlights. */
  const close = useCallback(() => setAddress(null), [])
  const nodes = useCanvasStore(selectNonGeometryNodes),
    edges = useCanvasStore(state => state.edges)
  const configuration = useCanvasStore(state => state.networkConfiguration),
    groups = useCanvasStore(state => state.groups)
  const recipes = useRecipeStore(state => state.recipes),
    environment = useSettingsStore(state => state.units)
  const overview = useMemo(
    () =>
      address === null
        ? null
        : inspectResourceNetworks({ nodes, edges, recipes, environment, configuration }, groups),
    [address, nodes, edges, recipes, environment, configuration, groups],
  )
  const network = address ? overview?.networkByPort.get(address) : undefined
  const nodeIds = useMemo(() => (network ? new Set(network.nodeIds) : EMPTY_IDS), [network])
  const edgeIds = useMemo(() => (network ? new Set(network.edgeIds) : EMPTY_IDS), [network])
  return { address, overview, network, environment, nodeIds, edgeIds, open, close }
}
