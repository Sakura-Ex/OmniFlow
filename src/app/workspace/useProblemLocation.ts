import { useCallback, useMemo, useState } from 'react'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { calculationDocumentKey } from '@/features/calculation/calculationSession'
import { resolveProblemLocation, type ProblemLocation } from '@/features/calculation/problemLocation'

/** Keep diagnostic navigation separate from selection, persisted content and editor drafts.
 * @returns Located identities tied to the current calculation inputs and an explicit clear action.
 */
export function useProblemLocation() {
  const nodes = useCanvasStore(state => state.nodes), edges = useCanvasStore(state => state.edges)
  const configuration = useCanvasStore(state => state.networkConfiguration)
  const revision = useCanvasStore(state => state.documentRevision)
  const recipes = useRecipeStore(state => state.recipes), environment = useSettingsStore(state => state.units)
  const key = useMemo(() => calculationDocumentKey(nodes, edges, recipes, configuration, environment), [nodes, edges, recipes, configuration, environment])
  const [located, setLocated] = useState<{ key: string; revision: number; location: ProblemLocation } | null>(null)
  const clear = useCallback(() => setLocated(null), [])
  const location = located?.key === key && located.revision === revision ? located.location : null
  return { location, nodeIds: new Set(location?.nodeIds), edgeIds: new Set(location?.edgeIds),
    locate: (evidence: Partial<ProblemLocation>) => {
      const resolved = resolveProblemLocation(nodes, edges, evidence)
      setLocated({ key, revision, location: resolved })
      return resolved
    },
    clear,
  }
}
