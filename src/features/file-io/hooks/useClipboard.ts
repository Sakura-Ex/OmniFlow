import type { RecipeNodeData } from '@/common/types/recipe'
import { portKey } from '@/common/utils/portAddress'
import { cloneNodeGroups } from '@/features/canvas/nodeGroups'
import { mapGraphNodeData } from '@/common/utils/graphNode'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { t } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { remapNetworkConfiguration } from '@/features/calculation/networkConfig'
import { readClipboardDocument } from '../clipboardDocument'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { mergeResourceRegistries } from '@/features/resource-registry/resourceDependencies'
import { clipboardResourceDependencies } from '../clipboardDependencies'
import { encodeCanvasDocument, type ParsedCanvasDocument, type PersistedCanvasDocument } from '../canvasDocument'
import { cloneSubgraph } from '@/features/canvas/cloneSubgraph'
import { useCallback, useEffect, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { stripState } from '@/features/canvas/canvas.utils'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { ClipboardSession, clipboardWriter, type ClipboardWriteTicket } from '../clipboardSession'

/** Shape of the clipboard serialisation payload. */
type ClipboardPayload = PersistedCanvasDocument

/** Parameters for the `useClipboard` hook. */
type UseClipboardParams = {
  nodesRef: MutableRefObject<Node[]>
  edgesRef: MutableRefObject<Edge[]>
  setNodes: (nodes: Node[]) => void
  setEdges: (edges: Edge[]) => void
  commitEdit: (action: () => void) => void
  onDeleteSelected: () => void
  getDocumentIdentity: () => unknown
  requestDocumentEdit: (action: () => void) => void
}

/** Authoritative state captured by one cut operation. */
type ClipboardCutSnapshot = {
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
function captureCutSnapshot(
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
function sameCutSnapshot(left: ClipboardCutSnapshot, right: ClipboardCutSnapshot): boolean {
  return left.nodes === right.nodes
    && left.edges === right.edges
    && left.recipes === right.recipes
    && left.canvasNodes === right.canvasNodes
    && left.canvasEdges === right.canvasEdges
    && left.canvasGroups === right.canvasGroups
    && left.networkConfiguration === right.networkConfiguration
    && left.registry === right.registry
    && left.environment === right.environment
}

/**
 * Provides clipboard operations — copy, cut, paste, and duplicate — for
 * selected nodes and edges.
 *
 * @param root0 - Hook parameters.
 * @param root0.nodesRef - Mutable ref holding the current node array.
 * @param root0.edgesRef - Mutable ref holding the current edge array.
 * @param root0.setNodes - State setter for nodes.
 * @param root0.setEdges - State setter for edges.
 * @param root0.commitEdit - Apply one rollback-capable document transaction.
 * @param root0.onDeleteSelected - Callback that deletes the currently selected items.
 * @param root0.getDocumentIdentity - Read the stable identity of the current document session.
 * @param root0.requestDocumentEdit - Resolve current editor drafts before accepting an asynchronous edit.
 * @returns An object with {@link handleCopy}, {@link handlePaste},
 *          {@link handleCut} and {@link handleDuplicate}.
 */
export function useClipboard({
  nodesRef,
  edgesRef,
  setNodes,
  setEdges,
  commitEdit,
  onDeleteSelected,
  getDocumentIdentity, requestDocumentEdit,
}: UseClipboardParams) {
  const [session] = useState(() => new ClipboardSession<unknown, ClipboardCutSnapshot>(sameCutSnapshot))
  useEffect(() => {
    session.attach()
    return () => session.detach()
  }, [session])

  const collectSelection = useCallback(() => {
    const selectedNodes = nodesRef.current.filter((node) => node.selected)
    const selectedNodeIds = new Set(selectedNodes.map((node) => node.id))
    const selectedEdges = edgesRef.current.filter(
      (edge) => edge.selected || (selectedNodeIds.has(edge.source) && selectedNodeIds.has(edge.target))
    )
    return { selectedNodes, selectedEdges }
  }, [edgesRef, nodesRef])

  const buildCopyPayload = useCallback((): ClipboardPayload | null => {
    try {
      const { selectedNodes, selectedEdges } = collectSelection()
      if (selectedNodes.length === 0) return null

      const recipes = useRecipeStore.getState().dumpAll()
      const copiedRecipes: Record<string, RecipeNodeData> = {}
      const enrichedNodes = selectedNodes.map((node) => {
        if (node.type === 'recipeNode') {
          const recipe = recipes[node.id]
          if (!recipe) throw new Error(`Missing recipe: ${node.id}`)
          const data = stripCalculationResults(recipe)
          copiedRecipes[node.id] = data
          return { ...node, data }
        }
        return mapGraphNodeData(node, stripCalculationResults)
      })

      const { categories, overrides, entries } = useGlobalResourceTable.getState()
      return encodeCanvasDocument({
        networkConfiguration: (() => {
          const configuration = useCanvasStore.getState().networkConfiguration
          const ids = new Set(selectedNodes.map((node) => node.id))
          const nodeIds = Object.fromEntries(selectedNodes.map((node) => [node.id, node.id]))
          const addresses = Object.fromEntries(Object.keys(configuration.ports).filter((key) => ids.has(JSON.parse(key)[0])).map((key) => [key, key]))
          return remapNetworkConfiguration(configuration, nodeIds, addresses)
        })(),
        environment: useSettingsStore.getState().units,
        registry: clipboardResourceDependencies(enrichedNodes, useSettingsStore.getState().units, { categories, overrides, entries }),
        ui: { groups: useCanvasStore.getState().groups.map(group => ({ ...group, nodeIds: group.nodeIds.filter(id => selectedNodes.some(node => node.id === id)) })).filter(group => group.nodeIds.length), nodes: stripState(JSON.parse(JSON.stringify(enrichedNodes))), edges: stripState(JSON.parse(JSON.stringify(selectedEdges))) },
        domain: { recipes: copiedRecipes },
      })
    } catch (error) {
      alert(error instanceof Error ? error.message : String(error))
      return null
    }
  }, [collectSelection])

  const writePayload = useCallback(async (ticket: ClipboardWriteTicket, payload: ClipboardPayload): Promise<boolean> => {
    const written = await clipboardWriter.write(payload)
    if (written) session.completeWrite(ticket, payload)
    return written
  }, [session])

  const handleCopy = useCallback(async () => {
    const copy = session.beginCopy()
    const payload = buildCopyPayload()
    // Ordinary copy retains the existing tab-local fallback; cut requires a
    // successful system write before it can remove anything.
    if (!payload) return false
    session.retainCopy(copy, payload)
    return writePayload(copy, payload)
  }, [buildCopyPayload, session, writePayload])

  const pastePayload = useCallback((payload: ParsedCanvasDocument, offset: number) => {
    if (!payload.ui.nodes.length) return
    const registry = clipboardResourceDependencies(payload.ui.nodes, payload.environment, payload.registry)
    const mergedRegistry = mergeResourceRegistries(useGlobalResourceTable.getState(), registry)
    const cloned = cloneSubgraph(payload.ui.nodes, payload.ui.edges, offset)
    const { nodes: nextNodes, edges: nextEdges } = cloned
    for (const address of Object.keys(payload.networkConfiguration.ports)) {
      const [nodeId, portId] = JSON.parse(address) as [string, string]
      if (cloned.nodeIds[nodeId]) cloned.portAddresses[address] = portKey(cloned.nodeIds[nodeId], cloned.remapPort(nodeId, portId)!)
    }
    const copied = remapNetworkConfiguration(payload.networkConfiguration, cloned.nodeIds, cloned.portAddresses)
    const current = useCanvasStore.getState().networkConfiguration

    const clearedNodes = nodesRef.current.map((node) => ({ ...node, selected: false }))
    const clearedEdges = edgesRef.current.map((edge) => ({ ...edge, selected: false }))
    const mergedNodes = [...clearedNodes, ...nextNodes]
    const mergedEdges = [...clearedEdges, ...nextEdges]

    commitEdit(() => {
      useGlobalResourceTable.getState().restore(mergedRegistry)
      useCanvasStore.getState().setNetworkConfiguration({ ...current, ports: { ...current.ports, ...copied.ports }, machines: { ...current.machines, ...copied.machines } })
      nextNodes.forEach((node) => {
        if (node.type === 'recipeNode' && node.data) {
          const recipe = cloned.recipes[node.id]
          if (!recipe) throw new Error(`Missing cloned recipe: ${node.id}`)
          useRecipeStore.getState().setRecipe(node.id, recipe)
        }
      })
      setNodes(mergedNodes)
      setEdges(mergedEdges)
      useCanvasStore.getState().setGroups([...useCanvasStore.getState().groups, ...cloneNodeGroups(payload.ui.groups ?? [], cloned.nodeIds)])
    })
    nodesRef.current = mergedNodes
    edgesRef.current = mergedEdges
  }, [edgesRef, nodesRef, setEdges, setNodes, commitEdit])

  const handlePaste = useCallback(async () => {
    const paste = session.beginPaste(getDocumentIdentity())
    const isCurrent = () => session.isPasteCurrent(paste, getDocumentIdentity())
    let payload: unknown
    let text: string | undefined
    try {
      if (navigator.clipboard?.readText) text = await navigator.clipboard.readText()
    } catch {
      // A denied/unavailable system clipboard may use this tab's explicit copy.
    }
    if (!isCurrent()) return
    if (text === undefined) payload = session.fallback()
    else {
      if (!text.trim()) { alert(t('shell.clipboardEmpty')); return }
      try { payload = JSON.parse(text) }
      catch (error) { alert(error instanceof Error ? error.message : String(error)); return }
    }
    if (!payload) return
    const captured = payload
    requestDocumentEdit(() => {
      // Keep the ownership check, edit and completion synchronous and non-reentrant.
      if (!isCurrent()) return
      let parsed: ParsedCanvasDocument
      // A draft save may have changed the receiving unit environment.
      try { parsed = readClipboardDocument(captured, useSettingsStore.getState().units) }
      catch (error) { alert(error instanceof Error ? error.message : String(error)); return }
      try {
        pastePayload(parsed, session.nextPasteOffset(30))
        session.completePaste()
      } catch (error) { alert(error instanceof Error ? error.message : String(error)) }
    })
  }, [pastePayload, getDocumentIdentity, requestDocumentEdit, session])

  const handleCut = useCallback(async () => {
    const identity = getDocumentIdentity()
    const cut = session.beginCut(identity, captureCutSnapshot(nodesRef, edgesRef))
    // A pending cut owns these exact objects, never a later selection or draft.
    const isCurrent = () => session.isCutCurrent(
      cut,
      getDocumentIdentity(),
      captureCutSnapshot(nodesRef, edgesRef),
    )
    const payload = buildCopyPayload()
    if (!payload) {
      session.cancelCut(cut)
      return
    }
    if (!await writePayload(cut, payload)) {
      session.cancelCut(cut)
      return
    }
    if (!isCurrent()) {
      session.cancelCut(cut)
      return
    }
    requestDocumentEdit(() => {
      if (!isCurrent()) {
        session.cancelCut(cut)
        return
      }
      session.completeCut()
      onDeleteSelected()
    })
  }, [buildCopyPayload, writePayload, onDeleteSelected, getDocumentIdentity, requestDocumentEdit, nodesRef, edgesRef, session])

  const handleDuplicate = useCallback(() => {
    const duplicate = session.beginCopy()
    const payload = buildCopyPayload()
    if (!payload) return
    session.retainCopy(duplicate, payload)
    try {
      pastePayload(readClipboardDocument(payload, useSettingsStore.getState().units), session.nextPasteOffset(20))
      session.recordDuplicate()
    } catch (error) { alert(error instanceof Error ? error.message : String(error)) }
  }, [buildCopyPayload, pastePayload, session])

  return {
    handleCopy,
    handlePaste,
    handleCut,
    handleDuplicate,
  }
}
