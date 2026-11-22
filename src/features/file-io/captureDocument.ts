import { useCanvasStore } from '@/features/canvas/canvas.store'
import { serializeRecipes, useRecipeStore } from '@/features/recipe/recipe.store'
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

/** Capture the complete document's owner references before comparison or encoding.
 * @returns Authoritative inputs shared by cache identity and snapshot construction.
 */
function readDocumentInputs() {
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

/** Compare owner references and the persisted fields of transient canvas updates.
 * @param prior - Inputs of the previous successful snapshot.
 * @param next - Newly read document inputs.
 * @returns Whether the previous snapshot can represent the new inputs.
 */
function sameDocumentInputs(
  prior: ReturnType<typeof readDocumentInputs>,
  next: ReturnType<typeof readDocumentInputs>,
) {
  return Object.entries(next).every(([key, value]) => {
    if (key === 'nodes')
      return (
        next.nodes === prior.nodes ||
        (next.nodes.length === prior.nodes.length &&
          next.nodes.every((node, index) => {
            const old = prior.nodes.at(index)
            if (!old) return false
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
            const old = prior.edges.at(index)
            return (
              edge === old || (old !== undefined && shallow(editableEdge(edge), editableEdge(old)))
            )
          }))
      )
    return value === prior[key as keyof typeof prior]
  })
}

/** Memoize captures by persisted owner inputs, without encoding runtime notifications.
 * @returns Synchronous reader, including a forced final snapshot for external effects.
 */
export function createDocumentCapture() {
  let cache:
    { inputs: ReturnType<typeof readDocumentInputs>; snapshot: DocumentCapture } | undefined
  return (force = false): DocumentCapture => {
    const next = readDocumentInputs()
    if (!force && cache && sameDocumentInputs(cache.inputs, next)) {
      cache.inputs = next
      return cache.snapshot
    }
    const document = encodeDocumentInputs(next)
    const snapshot = { document, key: documentKey(document) }
    cache = { inputs: next, snapshot }
    return snapshot
  }
}

/** Capture only persisted document content, excluding selection, measurements and results.
 * @returns An independent save/export snapshot from authoritative stores.
 */
export function captureDocument(): PersistedCanvasDocument {
  return encodeDocumentInputs(readDocumentInputs())
}

/** Encode only the captured owner inputs, preserving the shared persistence rules.
 * @param input - Complete owner references from one capture.
 * @returns Independent compact snapshot.
 */
function encodeDocumentInputs(
  input: ReturnType<typeof readDocumentInputs>,
): PersistedCanvasDocument {
  const recipes = serializeRecipes(input.recipes)
  return encodeCanvasDocument({
    networkConfiguration: input.configuration,
    environment: input.units,
    registry: { categories: input.categories, overrides: input.overrides, entries: input.entries },
    ui: {
      groups: input.groups,
      nodeDisplayMode: input.mode,
      nodes: input.nodes.map(node => {
        const editable = editableNode(node)
        if (editable.type === 'recipeNode')
          return { ...editable, data: { label: recipes[node.id]?.machine_name } }
        return editable
      }),
      edges: input.edges.map(editableEdge),
    },
    domain: { recipes },
  })
}
