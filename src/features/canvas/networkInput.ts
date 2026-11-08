import { useCanvasStore, type CanvasStore } from './canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import type { TopologyInspectionInput } from '@/features/calculation/networkTopology'

/** Canvas input and revision from one store read or subscription notification. */
export type NetworkCanvasSnapshot = Pick<
  CanvasStore,
  'nodes' | 'edges' | 'networkConfiguration' | 'documentRevision'
>

/** Topology/calculation references and the document revision captured alongside them. */
export interface NetworkInputCapture {
  input: TopologyInspectionInput
  documentRevision: number
}

/** Capture the complete network input and its revision for one synchronous workflow stage.
 * @param canvas - Supplied Canvas snapshot; omitted means one fresh Canvas read.
 * @returns Authoritative input references; callers detach them when retaining a calculation baseline.
 */
export function captureNetworkInput(
  canvas: NetworkCanvasSnapshot = useCanvasStore.getState(),
): NetworkInputCapture {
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
