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
import { useCallback, useEffect, useRef } from 'react'
import type { MutableRefObject } from 'react'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { stripState } from '@/features/canvas/canvas.utils'
import { useRecipeStore } from '@/features/recipe/recipe.store'

/** Shape of the clipboard serialisation payload. */
type ClipboardPayload = PersistedCanvasDocument

// System clipboard writes outlive React mounts. Keep their order at the IO
// owner so an older copy cannot overwrite a later successful cut after remount.
let pendingClipboardWrite: Promise<boolean> | null = null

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
  const copyBufferRef = useRef<ClipboardPayload | null>(null)
  const pasteCountRef = useRef(0)
  const pasteGeneration = useRef(0)
  const copyGeneration = useRef(0)
  useEffect(() => () => {
    copyGeneration.current += 1
    pasteGeneration.current += 1
  }, [])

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

  const writePayload = useCallback((payload: ClipboardPayload): Promise<boolean> => {
    const generation = copyGeneration.current
    const write = async () => {
      try {
        if (!navigator.clipboard?.writeText) return false
        await navigator.clipboard.writeText(JSON.stringify(payload))
        if (generation === copyGeneration.current) copyBufferRef.current = payload
        return true
      } catch (error) {
        console.warn('clipboard write failed', error)
        return false
      }
    }
    const pending = pendingClipboardWrite
    const result = pending ? pending.then(write) : write()
    pendingClipboardWrite = result
    void result.then(() => {
      if (pendingClipboardWrite === result) pendingClipboardWrite = null
    })
    return result
  }, [])

  const handleCopy = useCallback(async () => {
    copyGeneration.current += 1
    const payload = buildCopyPayload()
    // Ordinary copy retains the existing tab-local fallback; cut requires a
    // successful system write before it can remove anything.
    if (payload) copyBufferRef.current = payload
    return payload ? writePayload(payload) : false
  }, [buildCopyPayload, writePayload])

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
    const identity = getDocumentIdentity()
    const generation = ++pasteGeneration.current
    const isCurrent = () => identity === getDocumentIdentity() && generation === pasteGeneration.current
    let payload: unknown
    let text: string | undefined
    try {
      if (navigator.clipboard?.readText) text = await navigator.clipboard.readText()
    } catch {
      // A denied/unavailable system clipboard may use this tab's explicit copy.
    }
    if (!isCurrent()) return
    if (text === undefined) payload = copyBufferRef.current
    else {
      if (!text.trim()) { alert(t('shell.clipboardEmpty')); return }
      try { payload = JSON.parse(text) }
      catch (error) { alert(error instanceof Error ? error.message : String(error)); return }
    }
    if (!payload) return
    const captured = payload
    requestDocumentEdit(() => {
      if (!isCurrent()) return
      let parsed: ParsedCanvasDocument
      // A draft save may have changed the receiving unit environment.
      try { parsed = readClipboardDocument(captured, useSettingsStore.getState().units) }
      catch (error) { alert(error instanceof Error ? error.message : String(error)); return }
      try {
        pastePayload(parsed, 30 * (pasteCountRef.current + 1))
        pasteCountRef.current += 1
      } catch (error) { alert(error instanceof Error ? error.message : String(error)) }
    })
  }, [pastePayload, getDocumentIdentity, requestDocumentEdit])

  const handleCut = useCallback(async () => {
    const generation = ++copyGeneration.current
    const identity = getDocumentIdentity()
    const nodes = nodesRef.current, edges = edgesRef.current
    const recipes = useRecipeStore.getState().recipes
    const canvas = useCanvasStore.getState()
    const registry = useGlobalResourceTable.getState()
    const environment = useSettingsStore.getState().units
    // A pending cut owns these exact objects, never a later selection or draft.
    const isCurrent = () => generation === copyGeneration.current
      && identity === getDocumentIdentity()
      && nodes === nodesRef.current && edges === edgesRef.current
      && recipes === useRecipeStore.getState().recipes
      && canvas.nodes === useCanvasStore.getState().nodes
      && canvas.edges === useCanvasStore.getState().edges
      && canvas.groups === useCanvasStore.getState().groups
      && canvas.networkConfiguration === useCanvasStore.getState().networkConfiguration
      && registry === useGlobalResourceTable.getState()
      && environment === useSettingsStore.getState().units
    const payload = buildCopyPayload()
    if (!payload) return
    if (!await writePayload(payload) || !isCurrent()) return
    requestDocumentEdit(() => {
      if (!isCurrent()) return
      copyGeneration.current += 1
      onDeleteSelected()
    })
  }, [buildCopyPayload, writePayload, onDeleteSelected, getDocumentIdentity, requestDocumentEdit, nodesRef, edgesRef])

  const handleDuplicate = useCallback(() => {
    copyGeneration.current += 1
    const payload = buildCopyPayload()
    if (!payload) return
    copyBufferRef.current = payload
    try {
      pastePayload(readClipboardDocument(payload, useSettingsStore.getState().units), 20 * (pasteCountRef.current + 1))
      pasteCountRef.current += 1
    } catch (error) { alert(error instanceof Error ? error.message : String(error)) }
  }, [buildCopyPayload, pastePayload])

  return {
    handleCopy,
    handlePaste,
    handleCut,
    handleDuplicate,
  }
}
