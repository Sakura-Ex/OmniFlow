import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import type { TopologyInspectionInput } from '@/features/calculation/networkTopology'

/** Topology/calculation references and the document revision captured alongside them. */
interface NetworkInputCapture {
  input: TopologyInspectionInput
  documentRevision: number
}

/** Capture the complete network input and its revision for one synchronous workflow stage.
 * @returns Authoritative input references; callers detach them when retaining a calculation baseline.
 */
export function captureNetworkInput(): NetworkInputCapture {
  const canvas = useCanvasStore.getState()
  return {
    input: {
      nodes: canvas.nodes,
      edges: canvas.edges,
      recipes: useRecipeStore.getState().recipes,
      configuration: canvas.networkConfiguration,
      environment: useSettingsStore.getState().units,
    },
    documentRevision: canvas.documentRevision,
  }
}
