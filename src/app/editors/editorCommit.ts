import { parseCanvasNode, validateRecipeDraft } from '@/features/canvas/canvas.validators'
import { ZodError } from 'zod'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { RecipeNodeData, EndpointPortPatch } from '@/common/types/recipe'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { documentKey } from '@/common/utils/saveBaseline'
import { buildResourceId, DEFAULT_RESOURCE_CATEGORY } from '@/common/utils/resourceId'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { configureEndpointPorts } from '@/features/calculation/endpointConfiguration'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import {
  disconnectNewGlobalPorts,
  editableRoutingPorts,
} from '@/features/recipe/routingTransitions'
import { validateModifierInstances } from '@/features/modifier/modifier.validation'

/** Save failures shared by all node editor containers; internal failures require diagnostics. */
export type EditorFailure = 'missing' | 'conflict' | 'invalid' | 'internal'
/** Preserve the open draft when its commit was rejected. */
export type EditorSaveResult =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'conflict' }
  | { ok: false; reason: 'invalid' | 'internal'; cause: unknown }
/** Execute all document mutations as one undoable transaction. */
export type EditorCommit = (action: () => void) => void
/** Target and editable identity captured together for one editor operation. */
export type NodeEditorCapture = { node: Node; baseline: string }

/** Capture editable data and its unit context without transient calculation fields.
 * @param id - Existing node identity.
 * @returns Target and stable edit baseline, or null for a missing authority.
 */
export function captureNodeEditor(id: string): NodeEditorCapture | null {
  const node = useCanvasStore.getState().nodes.find(item => item.id === id)
  if (!node) return null
  const data =
    node.type === 'recipeNode'
      ? useRecipeStore.getState().dumpAll()[id]
      : stripCalculationResults(node.data)
  if (data === undefined) return null
  return {
    node,
    baseline: documentKey({
      type: node.type,
      data,
      environment: useSettingsStore.getState().units,
    }),
  }
}

/** Refuse stale or deleted targets before entering the document transaction.
 * @param current - Target captured for the current commit.
 * @param baseline - Identity captured when the draft was opened.
 * @returns Failure reason, or null for a valid draft baseline.
 */
function conflict(
  current: NodeEditorCapture | null,
  baseline: string | null,
): 'missing' | 'conflict' | null {
  return current === null
    ? 'missing'
    : baseline === null || current.baseline !== baseline
      ? 'conflict'
      : null
}

/** Save a recipe and routing consequences as one reversible document edit.
 * @param id - Recipe node identity.
 * @param data - Validated draft recipe.
 * @param baseline - Original editable identity.
 * @param commit - History-aware atomic transaction.
 * @param setNodes - Canvas node setter.
 * @returns Save outcome; failures leave the editor open.
 */
export function commitRecipeEditor(
  id: string,
  data: RecipeNodeData,
  baseline: string | null,
  commit: EditorCommit,
  setNodes: (nodes: Node[]) => void,
): EditorSaveResult {
  try {
    const current = captureNodeEditor(id)
    const reason = conflict(current, baseline)
    if (reason) return { ok: false, reason }
    if (current?.node.type !== 'recipeNode') return { ok: false, reason: 'missing' }
    const validation = validateRecipeDraft(data)
    if (!validation.success) return { ok: false, reason: 'invalid', cause: validation.error }
    try {
      validateModifierInstances(data.active_modifiers ?? [])
    } catch (cause) {
      return { ok: false, reason: 'invalid', cause }
    }
    commit(() => {
      const previous = useRecipeStore.getState().recipes[id]
      const saved = useRecipeStore.getState().setRecipe(id, stripCalculationResults(data))
      const canvas = useCanvasStore.getState()
      const nextEdges = disconnectNewGlobalPorts(
        id,
        previous ? editableRoutingPorts('recipeNode', previous) : [],
        editableRoutingPorts('recipeNode', saved),
        canvas.edges,
      )
      if (nextEdges !== canvas.edges) canvas.setEdges(nextEdges)
      setNodes(
        canvas.nodes.map(node =>
          node.id === id && node.type === 'recipeNode'
            ? { ...node, data: { ...node.data, label: data.machine_name } }
            : node,
        ),
      )
    })
    return { ok: true }
  } catch (cause) {
    return { ok: false, reason: 'internal', cause }
  }
}

/** Save endpoint resources, routing and new boundary defaults in one transaction.
 * @param id - Endpoint identity.
 * @param patch - Validated editable endpoint fields.
 * @param baseline - Original editable identity.
 * @param commit - History-aware atomic transaction.
 * @param setNodes - Canvas node setter.
 * @returns Save outcome, with no partial writes on failure.
 */
export function commitEndpointEditor(
  id: string,
  patch: EndpointPortPatch,
  baseline: string | null,
  commit: EditorCommit,
  setNodes: (nodes: Node[]) => void,
): EditorSaveResult {
  try {
    const current = captureNodeEditor(id)
    const reason = conflict(current, baseline)
    if (reason) return { ok: false, reason }
    const canvas = useCanvasStore.getState()
    const previous = current!.node
    if (previous.type !== 'sourceNode' && previous.type !== 'targetNode')
      return { ok: false, reason: 'missing' }
    let edited: Node
    try {
      edited = parseCanvasNode({
        ...previous,
        data: stripCalculationResults({ ...previous.data, ...patch }),
      })
    } catch (cause) {
      if (cause instanceof ZodError) return { ok: false, reason: 'invalid', cause }
      throw cause
    }
    if (edited.type !== 'sourceNode' && edited.type !== 'targetNode')
      throw new Error('Expected endpoint')
    const configuration = configureEndpointPorts(
      canvas.networkConfiguration,
      edited,
      useSettingsStore.getState().units,
    )
    const edges = disconnectNewGlobalPorts(
      id,
      editableRoutingPorts(previous.type, previous.data),
      editableRoutingPorts(previous.type, edited.data),
      canvas.edges,
    )
    commit(() => {
      const registry = useGlobalResourceTable.getState()
      for (const port of patch.ports ?? []) {
        if (port.id?.trim())
          registry.ensureEntry(buildResourceId(port.category ?? DEFAULT_RESOURCE_CATEGORY, port.id))
      }
      setNodes(canvas.nodes.map(node => (node.id === id ? edited : node)))
      if (edges !== canvas.edges) canvas.setEdges(edges)
      canvas.setNetworkConfiguration(configuration)
    })
    return { ok: true }
  } catch (cause) {
    return { ok: false, reason: 'internal', cause }
  }
}
