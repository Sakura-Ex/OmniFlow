import type { RecipeNodeData } from '@/common/types/recipe'
import { parsePortKey, portKey } from '@/common/utils/portAddress'
import { cloneNodeGroups } from '@/features/canvas/nodeGroups'
import { mapGraphNodeData } from '@/common/utils/graphNode'
import { stripCalculationResults } from '@/common/utils/calculationState'
import { t } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { remapNetworkConfiguration } from '@/features/calculation/networkConfig'
import {
  planClipboardPaste,
  resolveClipboardPaste,
  type ClipboardPastePlan,
  type ClipboardPasteChoices,
  type ResolvedClipboardPaste,
} from '../clipboardPastePlan'
import type { RunDocumentOperation } from '@/common/types/documentOperation'
import { documentKey } from '@/common/utils/saveBaseline'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { clipboardResourceDependencies } from '../clipboardDependencies'
import {
  encodeCanvasDocument,
  type ParsedCanvasDocument,
  type PersistedCanvasDocument,
} from '../canvasDocument'
import { cloneSubgraph } from '@/features/canvas/cloneSubgraph'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { deepClone, stripState } from '@/features/canvas/canvas.utils'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import {
  ClipboardSession,
  clipboardWriter,
  systemClipboard,
  type ClipboardWriteTicket,
} from '../clipboardSession'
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
  setNodes: (nodes: Node[]) => void
  setEdges: (edges: Edge[]) => void
  commitEdit: (action: () => void) => void
  onDeleteSelected: () => void
  getDocumentIdentity: () => unknown
  requestDocumentEdit: (action: () => void) => void
  runDocumentOperation: RunDocumentOperation
}

/** Presentation of one pending paste; the hook owns decisions and resolution. */
export interface ClipboardPasteReview {
  plan: ClipboardPastePlan
  choices: ClipboardPasteChoices
  resolved?: ResolvedClipboardPaste
  error: string
  changed: boolean
  onChange: (choices: ClipboardPasteChoices) => void
  onConfirm: () => void
  onCancel: () => void
}

/** Read only the receiving document owners, never selection or calculation state.
 * @returns Current target inputs for the pure domain planner.
 */
function pasteTarget() {
  const { categories, overrides, entries } = useGlobalResourceTable.getState()
  return {
    environment: useSettingsStore.getState().units,
    registry: { categories, overrides, entries },
  }
}

/** Compare the effects an author reviewed, excluding unrelated target declarations.
 * @param plan - Relevant definitions and TPS.
 * @param resolved - Actual additions, overwrites and identity mappings.
 * @returns Stable identity of the review summary.
 */
function reviewKey(plan: ClipboardPastePlan, resolved: ResolvedClipboardPaste): string {
  return documentKey({
    conflicts: plan.conflicts,
    tpsChange: plan.tpsChange,
    addedUnits: resolved.addedUnits,
    addedPrefixes: resolved.addedPrefixes,
    replacedUnits: resolved.replacedUnits,
    replacedPrefixes: resolved.replacedPrefixes,
    unitIds: resolved.unitIds,
    prefixIds: resolved.prefixIds,
  })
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
 * @param root0.runDocumentOperation - Application authorization and cancellation boundary.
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
  const [pasteReview, setPasteReview] = useState<ClipboardPasteReview | null>(null)
  const [pasteNotice, setPasteNotice] = useState<Pick<
    ResolvedClipboardPaste,
    'addedUnits' | 'addedPrefixes'
  > | null>(null)
  const pending = useRef<{
    controller: AbortController
    refresh?: () => void
    isCurrent: () => boolean
  } | null>(null)
  useEffect(() => {
    session.attach()
    /** Abort an obsolete paste or ask its active review to refresh bounds and conflicts. */
    const refresh = () => {
      const operation = pending.current
      if (operation && !operation.isCurrent()) operation.controller.abort()
      else operation?.refresh?.()
    }
    const stop = [useSettingsStore.subscribe(refresh), useGlobalResourceTable.subscribe(refresh)]
    return () => {
      session.detach()
      pending.current?.controller.abort()
      stop.forEach(dispose => dispose())
    }
  }, [session])
  useEffect(() => {
    if (pending.current && !pending.current.isCurrent()) pending.current.controller.abort()
  })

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
  const pastePayload = useCallback(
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
      nodesRef.current = mergedNodes
      edgesRef.current = mergedEdges
    },
    [
      edgesRef,
      nodesRef,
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

  /** Read the clipboard, review dependency conflicts and recheck the destination before committing. */
  const handlePaste = useCallback(async () => {
    pending.current?.controller.abort()
    const paste = session.beginPaste(getDocumentIdentity())
    const controller = new AbortController()
    /**
     * Check whether the paste can update the active document and panel.
     * @returns Whether this paste is active and its abort signal remains clear.
     */
    const isCurrent = () =>
      !controller.signal.aborted && session.isPasteCurrent(paste, getDocumentIdentity())
    const operation: NonNullable<typeof pending.current> = { controller, isCurrent }
    pending.current = operation
    let choices: ClipboardPasteChoices = {},
      accepted: string | undefined
    let previous: ClipboardPastePlan | undefined
    /**
     * Rebuild the paste plan from current document state and retain choices for unchanged conflicts.
     * @param input - Clipboard payload being prepared.
     * @returns The refreshed paste plan.
     */
    const updatePlan = (input: unknown) => {
      const plan = planClipboardPaste(input, pasteTarget())
      if (previous) {
        /**
         * Keep resolutions for unit conflicts whose definitions have stayed the same.
         * @param kind - Kind of definition to filter.
         * @param values - Previous resolutions keyed by definition ID.
         * @returns The surviving resolutions.
         */
        const retain = (
          kind: 'unit' | 'prefix',
          values: Readonly<Record<string, 'current' | 'source' | 'rename'>> | undefined,
        ) =>
          Object.fromEntries(
            plan.conflicts
              .filter(
                conflict =>
                  conflict.kind === kind &&
                  previous?.conflicts.some(
                    old =>
                      old.kind === kind &&
                      old.id === conflict.id &&
                      documentKey(old) === documentKey(conflict),
                  ),
              )
              .flatMap(conflict => {
                const choice = values?.[conflict.id]
                return choice ? [[conflict.id, choice] as const] : []
              }),
          )
        choices = {
          units: retain('unit', choices.units),
          prefixes: retain('prefix', choices.prefixes),
          acceptTargetTps:
            documentKey(previous.tpsChange) === documentKey(plan.tpsChange) &&
            choices.acceptTargetTps,
        }
      }
      previous = plan
      return plan
    }
    try {
      let payload: unknown, text: string | undefined
      try {
        const clipboard = systemClipboard()
        if (clipboard?.readText) text = await clipboard.readText()
      } catch {
        /* Only unavailable/denied system reads may use the explicit tab-local copy. */
      }
      if (!isCurrent()) return
      if (text === undefined) payload = session.fallback()
      else {
        if (!text.trim()) {
          alert(t('shell.clipboardEmpty'))
          return
        }
        payload = JSON.parse(text)
      }
      if (!payload || !updatePlan(payload).document.ui.nodes.length) return
      const input = payload
      const result = await runDocumentOperation({
        signal: controller.signal,
        authorizeFirst: true,
        /**
         * Abort the paste if the document or operation changed while awaiting user action.
         * @throws DOMException with the AbortError name when the paste is obsolete.
         */
        verify: () => {
          if (!isCurrent()) {
            controller.abort()
            throw new DOMException('Paste cancelled', 'AbortError')
          }
        },
        /**
         * Resolve conflicts in the current destination and wait for review before staging a paste.
         * @param ready - Callback that registers the final document mutation.
         */
        prepare: async ready => {
          while (isCurrent()) {
            const plan = updatePlan(input)
            const complete =
              plan.conflicts.every(
                conflict =>
                  (conflict.kind === 'unit' ? choices.units : choices.prefixes)?.[conflict.id],
              ) &&
              (!plan.tpsChange || choices.acceptTargetTps)
            let resolved: ResolvedClipboardPaste | undefined
            if (complete) {
              try {
                resolved = resolveClipboardPaste(plan, choices)
              } catch (error) {
                if (!plan.requiresConfirmation) throw error
              }
            }
            if (
              !plan.requiresConfirmation ||
              (resolved && accepted === reviewKey(plan, resolved))
            ) {
              const final = resolved ?? resolveClipboardPaste(plan, choices)
              ready(() => {
                pastePayload(final.document, session.nextPasteOffset(30))
                session.completePaste()
                setPasteNotice(
                  final.addedUnits.length || final.addedPrefixes.length
                    ? { addedUnits: final.addedUnits, addedPrefixes: final.addedPrefixes }
                    : null,
                )
              })
              return
            }
            await new Promise<void>(resume => {
              let displayedKey: string | undefined,
                changed = false
              /** Clean up the review and resume the pending paste when it is confirmed or aborted. */
              const finish = () => {
                controller.signal.removeEventListener('abort', finish)
                operation.refresh = undefined
                if (pending.current === operation) setPasteReview(null)
                resume()
              }
              /**
               * Refresh the conflicts and preview against the latest document state.
               * @param targetChanged - Whether the destination changed since the previous review.
               */
              const refresh = (targetChanged = false) => {
                if (!isCurrent()) {
                  controller.abort()
                  return
                }
                try {
                  const latest = updatePlan(input)
                  let preview: ResolvedClipboardPaste | undefined,
                    error = ''
                  const complete =
                    latest.conflicts.every(
                      conflict =>
                        (conflict.kind === 'unit' ? choices.units : choices.prefixes)?.[
                          conflict.id
                        ],
                    ) &&
                    (!latest.tpsChange || choices.acceptTargetTps)
                  if (complete) {
                    try {
                      preview = resolveClipboardPaste(latest, choices)
                    } catch (failure) {
                      error = failure instanceof Error ? failure.message : String(failure)
                    }
                  }
                  const key = documentKey({
                    conflicts: latest.conflicts,
                    tps: latest.tpsChange,
                    missingUnits: latest.missingUnits,
                    missingPrefixes: latest.missingPrefixes,
                    effects: preview ? reviewKey(latest, preview) : null,
                  })
                  if (targetChanged && displayedKey !== undefined && displayedKey !== key)
                    changed = true
                  displayedKey = key
                  setPasteReview({
                    plan: latest,
                    choices,
                    resolved: preview,
                    error,
                    changed,
                    /**
                     * Store updated conflict choices and recompute the preview.
                     * @param next - Next set of paste conflict choices.
                     */
                    onChange: next => {
                      choices = next
                      refresh()
                    },
                    /** Compare the reviewed plan with current state before accepting the preview. */
                    onConfirm: () => {
                      // Re-read synchronously; a click may precede React's next rendering of store changes.
                      const fresh = updatePlan(input)
                      if (
                        !preview ||
                        documentKey(fresh.conflicts) !== documentKey(latest.conflicts) ||
                        documentKey(fresh.tpsChange) !== documentKey(latest.tpsChange)
                      ) {
                        refresh()
                        return
                      }
                      const final = resolveClipboardPaste(fresh, choices)
                      if (reviewKey(fresh, final) !== reviewKey(latest, preview)) {
                        refresh()
                        return
                      }
                      accepted = reviewKey(fresh, final)
                      finish()
                    },
                    /**
                     * Abort the paste without changing the destination.
                     * @returns {void} Sends the abort signal to the pending review.
                     */
                    onCancel: () => controller.abort(),
                  })
                } catch (failure) {
                  if (isCurrent())
                    alert(failure instanceof Error ? failure.message : String(failure))
                  controller.abort()
                }
              }
              /**
               * Refresh the paste review after a change to the destination.
               * @returns {void}
               */
              /**
               * Refresh the paste review after a change to the destination.
               * @returns {void}
               */
              operation.refresh = () => refresh(true)
              controller.signal.addEventListener('abort', finish, { once: true })
              refresh()
            })
          }
        },
      })
      if (result.status === 'cancelled') controller.abort()
    } catch (error) {
      if (isCurrent()) alert(error instanceof Error ? error.message : String(error))
    } finally {
      controller.abort()
      if (pending.current === operation) {
        pending.current = null
        setPasteReview(null)
      }
    }
  }, [getDocumentIdentity, pastePayload, runDocumentOperation, session])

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
      pastePayload(
        resolveClipboardPaste(planClipboardPaste(payload, pasteTarget())).document,
        session.nextPasteOffset(20),
      )
      session.recordDuplicate()
    } catch (error) {
      alert(error instanceof Error ? error.message : String(error))
    }
  }, [buildCopyPayload, pastePayload, session])

  return {
    pasteReview,
    pasteNotice,
    /**
     * Clear the status notice from the last paste.
     * @returns {void} Clears the pending notice in component state.
     */
    dismissPasteNotice: () => setPasteNotice(null),
    handleCopy,
    handlePaste,
    handleCut,
    handleDuplicate,
  }
}
