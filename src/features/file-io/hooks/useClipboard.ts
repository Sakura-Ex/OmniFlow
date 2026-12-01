import type { RecipeNodeData } from '@/common/types/recipe'
import { parsePortKey, portKey } from '@/common/utils/portAddress'
import { cloneNodeGroups } from '@/features/canvas/nodeGroups'
import { mapGraphNodeData } from '@/common/utils/graphNode'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { remapNetworkConfiguration } from '@/features/calculation/networkConfig'
import { planClipboardPaste, resolveClipboardPaste } from '../clipboardPastePlan'
import type { RunDocumentOperation } from '@/common/types/documentOperation'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { clipboardResourceDependencies } from '../clipboardDependencies'
import {
  encodeCanvasDocument,
  type ParsedCanvasDocument,
  type PersistedCanvasDocument,
} from '../canvasDocument'
import { cloneSubgraph } from '@/features/canvas/cloneSubgraph'
import { useCallback, useState } from 'react'
import { pasteTarget, useClipboardPaste } from './useClipboardPaste'
import type { RefObject } from 'react'
import { publishGraphRefs } from '@/common/utils/graphRefs'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { deepClone, stripState } from '@/features/canvas/canvas.utils'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { ClipboardSession, clipboardWriter, type ClipboardWriteTicket } from '../clipboardSession'
import {
  captureCutSnapshot,
  sameCutSnapshot,
  type ClipboardCutSnapshot,
} from '../clipboardCutSnapshot'

/** Shape of the clipboard serialisation payload. */
type ClipboardPayload = PersistedCanvasDocument

/** Parameters for the `useClipboard` hook. */
type UseClipboardParams = {
  nodesRef: RefObject<Node[]>
  edgesRef: RefObject<Edge[]>
  syncGraphRefsFromStore?: () => void
  setNodes: (nodes: Node[]) => void
  setEdges: (edges: Edge[]) => void
  commitEdit: (action: () => void) => void
  onDeleteSelected: () => void
  getDocumentIdentity: () => unknown
  requestDocumentEdit: (action: () => void) => void
  runDocumentOperation: RunDocumentOperation
}

export type { ClipboardPasteReview } from './useClipboardPaste'

/**
 * Provides clipboard operations — copy, cut, paste, and duplicate — for
 * selected nodes and edges.
 *
 * @param root0 - Hook parameters.
 * @param root0.nodesRef - Mutable ref holding the current node array.
 * @param root0.edgesRef - Mutable ref holding the current edge array.
 * @param root0.syncGraphRefsFromStore - Read the owner's published arrays when using store-backed refs.
 * @param root0.setNodes - State setter for nodes.
 * @param root0.setEdges - State setter for edges.
 * @param root0.commitEdit - Apply one rollback-capable document transaction.
 * @param root0.onDeleteSelected - Callback that deletes the currently selected items.
 * @param root0.getDocumentIdentity - Read the stable identity of the current document session.
 * @param root0.requestDocumentEdit - Resolve current editor drafts before accepting an asynchronous edit.
 * @param root0.runDocumentOperation - Application authorization and cancellation boundary.
 * @returns An object with {@link handleCopy}, {@link handlePaste},
 *          {@link handleCut} and {@link handleDuplicate}.
 */
export function useClipboard({
  nodesRef,
  edgesRef,
  syncGraphRefsFromStore,
  setNodes,
  setEdges,
  commitEdit,
  onDeleteSelected,
  getDocumentIdentity,
  requestDocumentEdit,
  runDocumentOperation,
}: UseClipboardParams) {
  const dumpAll = useRecipeStore(state => state.dumpAll)
  const setEnvironment = useSettingsStore(state => state.setEnvironment)
  const restoreRegistry = useGlobalResourceTable(state => state.restore)
  const setNetworkConfiguration = useCanvasStore(state => state.setNetworkConfiguration)
  const setRecipe = useRecipeStore(state => state.setRecipe)
  const setGroups = useCanvasStore(state => state.setGroups)
  const [session] = useState(
    () => new ClipboardSession<unknown, ClipboardCutSnapshot>(sameCutSnapshot),
  )
  /** Collect selected nodes and both selected and internally connecting edges. */
  const collectSelection = useCallback(() => {
    const selectedNodes = nodesRef.current.filter(node => node.selected)
    const selectedNodeIds = new Set(selectedNodes.map(node => node.id))
    const selectedEdges = edgesRef.current.filter(
      edge =>
        edge.selected || (selectedNodeIds.has(edge.source) && selectedNodeIds.has(edge.target)),
    )
    return { selectedNodes, selectedEdges }
  }, [edgesRef, nodesRef])

  /** Capture selected nodes with their authoritative recipes and required document dependencies. */
  const buildCopyPayload = useCallback((): ClipboardPayload | null => {
    try {
      const { selectedNodes, selectedEdges } = collectSelection()
      if (selectedNodes.length === 0) return null

      const recipes = dumpAll()
      const copiedRecipes: Record<string, RecipeNodeData> = {}
      const enrichedNodes = selectedNodes.map(node => {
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
      const canvas = useCanvasStore.getState()
      const configuration = canvas.networkConfiguration
      const ids = new Set(selectedNodes.map(node => node.id))
      const nodeIds = Object.fromEntries(selectedNodes.map(node => [node.id, node.id]))
      const addresses = Object.fromEntries(
        Object.keys(configuration.ports)
          .filter(key => ids.has(parsePortKey(key)[0]))
          .map(key => [key, key]),
      )
      const networkConfiguration = remapNetworkConfiguration(configuration, nodeIds, addresses)
      const environment = useSettingsStore.getState().units
      return encodeCanvasDocument({
        networkConfiguration,
        environment,
        registry: clipboardResourceDependencies(enrichedNodes, environment, {
          categories,
          overrides,
          entries,
        }),
        ui: {
          groups: canvas.groups
            .map(group => ({
              ...group,
              nodeIds: group.nodeIds.filter(id => selectedNodes.some(node => node.id === id)),
            }))
            .filter(group => group.nodeIds.length),
          nodes: stripState(deepClone(enrichedNodes)),
          edges: stripState(deepClone(selectedEdges)),
        },
        domain: { recipes: copiedRecipes },
      })
    } catch (error) {
      alert(error instanceof Error ? error.message : String(error))
      return null
    }
  }, [collectSelection, dumpAll])

  /**
   * Write to the system clipboard and record a successful write against its session ticket.
   * @param ticket - Identity of the pending clipboard operation.
   * @param payload - Captured document fragment.
   * @returns Whether the clipboard write succeeded.
   */
  const writePayload = useCallback(
    async (ticket: ClipboardWriteTicket, payload: ClipboardPayload): Promise<boolean> => {
      const written = await clipboardWriter.write(payload)
      if (written) session.completeWrite(ticket, payload)
      return written
    },
    [session],
  )

  /** Retain the selected fragment in the tab before attempting the system clipboard write. */
  const handleCopy = useCallback(async () => {
    const copy = session.beginCopy()
    const payload = buildCopyPayload()
    // Ordinary copy retains the existing tab-local fallback; cut requires a
    // successful system write before it can remove anything.
    if (!payload) return false
    session.retainCopy(copy, payload)
    return writePayload(copy, payload)
  }, [buildCopyPayload, session, writePayload])

  /**
   * Clone and remap the incoming graph and commit it together with its resolved policies and dependencies.
   * @param payload - Parsed document with resolved dependency choices.
   * @param offset - Displacement applied to cloned node positions.
   */
  const applyPaste = useCallback(
    (payload: ParsedCanvasDocument, offset: number) => {
      if (!payload.ui.nodes.length) return
      const cloned = cloneSubgraph(payload.ui.nodes, payload.ui.edges, offset)
      const { nodes: nextNodes, edges: nextEdges } = cloned
      for (const address of Object.keys(payload.networkConfiguration.ports)) {
        const [nodeId, portId] = parsePortKey(address)
        const clonedId = cloned.nodeIds[nodeId]
        if (clonedId)
          cloned.portAddresses[address] = portKey(clonedId, cloned.remapPort(nodeId, portId))
      }
      const copied = remapNetworkConfiguration(
        payload.networkConfiguration,
        cloned.nodeIds,
        cloned.portAddresses,
      )
      const current = useCanvasStore.getState().networkConfiguration

      const clearedNodes = nodesRef.current.map(node => ({ ...node, selected: false }))
      const clearedEdges = edgesRef.current.map(edge => ({ ...edge, selected: false }))
      const mergedNodes = [...clearedNodes, ...nextNodes]
      const mergedEdges = [...clearedEdges, ...nextEdges]

      commitEdit(() => {
        setEnvironment(payload.environment)
        restoreRegistry(payload.registry)
        setNetworkConfiguration({
          ...current,
          ports: { ...current.ports, ...copied.ports },
          machines: { ...current.machines, ...copied.machines },
        })
        nextNodes.forEach(node => {
          if (node.type === 'recipeNode') {
            const recipe = cloned.recipes[node.id]
            if (!recipe) throw new Error(`Missing cloned recipe: ${node.id}`)
            setRecipe(node.id, recipe)
          }
        })
        setNodes(mergedNodes)
        setEdges(mergedEdges)
        setGroups([
          ...useCanvasStore.getState().groups,
          ...cloneNodeGroups(payload.ui.groups, cloned.nodeIds),
        ])
      })
      publishGraphRefs(
        { nodesRef, edgesRef },
        { nodes: mergedNodes, edges: mergedEdges },
        syncGraphRefsFromStore,
      )
    },
    [
      edgesRef,
      nodesRef,
      syncGraphRefsFromStore,
      setEdges,
      setNodes,
      commitEdit,
      setEnvironment,
      restoreRegistry,
      setNetworkConfiguration,
      setRecipe,
      setGroups,
    ],
  )

  const paste = useClipboardPaste({
    session,
    getDocumentIdentity,
    runDocumentOperation,
    pastePayload: applyPaste,
  })

  /** Remove the captured selection only after the clipboard write and cut validation succeed. */
  const handleCut = useCallback(async () => {
    const identity = getDocumentIdentity()
    const cut = session.beginCut(identity, captureCutSnapshot(nodesRef, edgesRef))
    // A pending cut owns these exact objects, never a later selection or draft.
    /**
     * Check whether the original cut still matches the current document and graph selection.
     * @returns Whether it is safe to delete the cut selection.
     */
    const isCurrent = () =>
      session.isCutCurrent(cut, getDocumentIdentity(), captureCutSnapshot(nodesRef, edgesRef))
    const payload = buildCopyPayload()
    if (!payload || !(await writePayload(cut, payload)) || !isCurrent()) {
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
  }, [
    buildCopyPayload,
    writePayload,
    onDeleteSelected,
    getDocumentIdentity,
    requestDocumentEdit,
    nodesRef,
    edgesRef,
    session,
  ])

  /** Duplicate the selected fragment within the canvas. */
  const handleDuplicate = useCallback(() => {
    const duplicate = session.beginCopy()
    const payload = buildCopyPayload()
    if (!payload) return
    session.retainCopy(duplicate, payload)
    try {
      applyPaste(
        resolveClipboardPaste(planClipboardPaste(payload, pasteTarget())).document,
        session.nextPasteOffset(20),
      )
      session.recordDuplicate()
    } catch (error) {
      alert(error instanceof Error ? error.message : String(error))
    }
  }, [buildCopyPayload, applyPaste, session])

  return {
    ...paste,
    handleCopy,
    handleCut,
    handleDuplicate,
  }
}
