import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { mapGraphNodeData } from '@/common/utils/graphNode'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { encodeCanvasDocument, type PersistedCanvasDocument } from './canvasDocument'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { shallow } from 'zustand/vanilla/shallow'
import { documentKey } from '@/common/utils/saveBaseline'
import type { GraphNode } from '@/common/types/graphNode'
import type { Edge } from 'reactflow'

/** Retain every persisted node property; recipe payloads have a separate owner.
 * @param node - Runtime canvas node.
 * @returns Persisted node projection before authoritative recipe labels are attached.
 */
function editableNode(node: GraphNode) {
  const { selected, dragging, width, height, positionAbsolute, ...editable } = node
  void selected
  void dragging
  void width
  void height
  void positionAbsolute
  if (editable.type === 'recipeNode') return { ...editable, data: {} }
  return mapGraphNodeData(editable, stripCalculationResults)
}

/** Preserve edge passthrough fields while removing transient selection.
 * @param edge - Runtime canvas edge.
 * @returns Persisted edge inputs.
 */
function editableEdge(edge: Edge) {
  const { selected, ...editable } = edge
  void selected
  return editable
}

/** One independent snapshot and its canonical identity, shared by document consumers. */
export interface DocumentCapture {
  document: PersistedCanvasDocument
  key: string
}

/** Memoize captures by persisted owner inputs, without encoding runtime notifications.
 * @returns Synchronous reader, including a forced final snapshot for external effects.
 */
export function createDocumentCapture() {
  let previous: ReturnType<typeof inputs> | undefined
  let captured: DocumentCapture
  /** Read references only; runtime owners do not participate in identity.
   * @returns Authoritative input references.
   */
  function inputs() {
    const canvas = useCanvasStore.getState(),
      registry = useGlobalResourceTable.getState()
    return {
      nodes: canvas.nodes,
      edges: canvas.edges,
      groups: canvas.groups,
      configuration: canvas.networkConfiguration,
      recipes: useRecipeStore.getState().recipes,
      units: useSettingsStore.getState().units,
      categories: registry.categories,
      overrides: registry.overrides,
      entries: registry.entries,
      mode: useNodeDisplayStore.getState().mode,
    }
  }
  return (force = false): DocumentCapture => {
    const next = inputs()
    const prior = previous
    const same =
      prior &&
      Object.entries(next).every(([key, value]) => {
        if (key === 'nodes')
          return (
            next.nodes === prior.nodes ||
            (next.nodes.length === prior.nodes.length &&
              next.nodes.every((node, index) => {
                // Equal-length store arrays are dense, so each position has an old node.
                const old = prior.nodes[index]!
                if (node === old) return true
                const a = editableNode(node),
                  b = editableNode(old)
                return (
                  shallow(a.data, b.data) &&
                  shallow({ ...a, data: undefined }, { ...b, data: undefined })
                )
              }))
          )
        if (key === 'edges')
          return (
            next.edges === prior.edges ||
            (next.edges.length === prior.edges.length &&
              next.edges.every((edge, index) => {
                // Equal-length store arrays are dense, so each position has an old edge.
                const old = prior.edges[index]!
                return edge === old || shallow(editableEdge(edge), editableEdge(old))
              }))
          )
        return value === prior[key as keyof typeof prior]
      })
    if (force || !same) {
      const document = captureDocument()
      captured = { document, key: documentKey(document) }
    }
    // Publish before callers update dirty state and synchronously notify again.
    previous = next
    return captured
  }
}

/** Capture only persisted document content, excluding selection, measurements and results.
 * @returns An independent save/export snapshot from authoritative stores.
 */
export function captureDocument(): PersistedCanvasDocument {
  const canvas = useCanvasStore.getState()
  const recipes = useRecipeStore.getState().dumpAll()
  const { categories, overrides, entries } = useGlobalResourceTable.getState()
  return encodeCanvasDocument({
    networkConfiguration: canvas.networkConfiguration,
    environment: useSettingsStore.getState().units,
    registry: { categories, overrides, entries },
    ui: {
      groups: canvas.groups,
      nodeDisplayMode: useNodeDisplayStore.getState().mode,
      nodes: canvas.nodes.map(node => {
        const editable = editableNode(node)
        if (editable.type === 'recipeNode')
          return { ...editable, data: { label: recipes[node.id]?.machine_name } }
        return editable
      }),
      edges: canvas.edges.map(editableEdge),
    },
    domain: { recipes },
  })
}
