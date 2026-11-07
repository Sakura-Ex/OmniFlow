import type { MutableRefObject } from 'react'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useSettingsStore } from '@/features/settings/settings.store'

/** Authoritative state captured by one cut operation. */
export type ClipboardCutSnapshot = {
  nodes: Node[]
  edges: Edge[]
  recipes: ReturnType<typeof useRecipeStore.getState>['recipes']
  canvasNodes: ReturnType<typeof useCanvasStore.getState>['nodes']
  canvasEdges: ReturnType<typeof useCanvasStore.getState>['edges']
  canvasGroups: ReturnType<typeof useCanvasStore.getState>['groups']
  networkConfiguration: ReturnType<typeof useCanvasStore.getState>['networkConfiguration']
  registry: ReturnType<typeof useGlobalResourceTable.getState>
  environment: ReturnType<typeof useSettingsStore.getState>['units']
}

/** Capture every authoritative object a cut is allowed to delete.
 * @param nodesRef - Current command-surface node array.
 * @param edgesRef - Current command-surface edge array.
 * @returns A snapshot of all state owned by the cut.
 */
export function captureCutSnapshot(
  nodesRef: MutableRefObject<Node[]>,
  edgesRef: MutableRefObject<Edge[]>,
): ClipboardCutSnapshot {
  const canvas = useCanvasStore.getState()
  return {
    nodes: nodesRef.current,
    edges: edgesRef.current,
    recipes: useRecipeStore.getState().recipes,
    canvasNodes: canvas.nodes,
    canvasEdges: canvas.edges,
    canvasGroups: canvas.groups,
    networkConfiguration: canvas.networkConfiguration,
    registry: useGlobalResourceTable.getState(),
    environment: useSettingsStore.getState().units,
  }
}

/** Compare a delayed cut with the current document without mutating either.
 * @param left - State captured when the cut started.
 * @param right - State presented when the cut resumes.
 * @returns Whether every authoritative object still matches.
 */
export function sameCutSnapshot(left: ClipboardCutSnapshot, right: ClipboardCutSnapshot): boolean {
  return (
    left.nodes === right.nodes &&
    left.edges === right.edges &&
    left.recipes === right.recipes &&
    left.canvasNodes === right.canvasNodes &&
    left.canvasEdges === right.canvasEdges &&
    left.canvasGroups === right.canvasGroups &&
    left.networkConfiguration === right.networkConfiguration &&
    left.registry === right.registry &&
    left.environment === right.environment
  )
}
