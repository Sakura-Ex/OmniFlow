import { useCallback, useMemo, useState } from 'react'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { selectNonGeometryNodes } from '@/features/canvas/flowNodeAdapter'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { calculationDocumentKey } from '@/features/calculation/calculationSession'
import {
  resolveProblemLocation,
  type ProblemLocation,
} from '@/features/calculation/problemLocation'

const EMPTY_IDS = new Set<string>()

/** Keep diagnostic navigation separate from selection, persisted content and editor drafts.
 * @returns Located identities tied to the current calculation inputs and an explicit clear action.
 */
export function useProblemLocation() {
  const nodes = useCanvasStore(selectNonGeometryNodes),
    edges = useCanvasStore(state => state.edges)
  const configuration = useCanvasStore(state => state.networkConfiguration)
  const revision = useCanvasStore(state => state.documentRevision)
  const recipes = useRecipeStore(state => state.recipes),
    environment = useSettingsStore(state => state.units)
  const [located, setLocated] = useState<{
    key: string
    revision: number
    location: ProblemLocation
  } | null>(null)
  const hasLocation = located !== null
  const key = useMemo(
    () =>
      hasLocation
        ? calculationDocumentKey(nodes, edges, recipes, configuration, environment)
        : null,
    [hasLocation, nodes, edges, recipes, configuration, environment],
  )
  /** Clear the current problem location and its highlight. */
  const clear = useCallback(() => setLocated(null), [])
  const location = located?.key === key && located.revision === revision ? located.location : null
  const nodeIds = useMemo(() => (location ? new Set(location.nodeIds) : EMPTY_IDS), [location])
  const edgeIds = useMemo(() => (location ? new Set(location.edgeIds) : EMPTY_IDS), [location])
  return {
    location,
    nodeIds,
    edgeIds,
    /**
     * Locate the canvas members identified by diagnostic evidence.
     * @param evidence - Diagnostic evidence to map to nodes and edges.
     * @returns Resolved problem location for viewport and status handling.
     */
    locate: (evidence: Partial<ProblemLocation>) => {
      const resolved = resolveProblemLocation(nodes, edges, evidence)
      setLocated({
        key: calculationDocumentKey(nodes, edges, recipes, configuration, environment),
        revision,
        location: resolved,
      })
      return resolved
    },
    clear,
  }
}
