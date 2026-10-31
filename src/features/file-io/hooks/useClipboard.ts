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
import type { MutableRefObject } from 'react'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { deepClone, stripState } from '@/features/canvas/canvas.utils'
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

  const collectSelection = useCallback(() => {
    const selectedNodes = nodesRef.current.filter(node => node.selected)
    const selectedNodeIds = new Set(selectedNodes.map(node => node.id))
    const selectedEdges = edgesRef.current.filter(
      edge =>
        edge.selected || (selectedNodeIds.has(edge.source) && selectedNodeIds.has(edge.target)),
    )
    return { selectedNodes, selectedEdges }
  }, [edgesRef, nodesRef])

  const buildCopyPayload = useCallback((): ClipboardPayload | null => {
    try {
      const { selectedNodes, selectedEdges } = collectSelection()
      if (selectedNodes.length === 0) return null

      const recipes = useRecipeStore.getState().dumpAll()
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
      return encodeCanvasDocument({
        networkConfiguration: (() => {
          const configuration = useCanvasStore.getState().networkConfiguration
          const ids = new Set(selectedNodes.map(node => node.id))
          const nodeIds = Object.fromEntries(selectedNodes.map(node => [node.id, node.id]))
          const addresses = Object.fromEntries(
            Object.keys(configuration.ports)
              .filter(key => ids.has(parsePortKey(key)[0]))
              .map(key => [key, key]),
          )
          return remapNetworkConfiguration(configuration, nodeIds, addresses)
        })(),
        environment: useSettingsStore.getState().units,
        registry: clipboardResourceDependencies(enrichedNodes, useSettingsStore.getState().units, {
          categories,
          overrides,
          entries,
        }),
        ui: {
          groups: useCanvasStore
            .getState()
            .groups.map(group => ({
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
  }, [collectSelection])

  const writePayload = useCallback(
    async (ticket: ClipboardWriteTicket, payload: ClipboardPayload): Promise<boolean> => {
      const written = await clipboardWriter.write(payload)
      if (written) session.completeWrite(ticket, payload)
      return written
    },
    [session],
  )

  const handleCopy = useCallback(async () => {
    const copy = session.beginCopy()
    const payload = buildCopyPayload()
    // Ordinary copy retains the existing tab-local fallback; cut requires a
    // successful system write before it can remove anything.
    if (!payload) return false
    session.retainCopy(copy, payload)
    return writePayload(copy, payload)
  }, [buildCopyPayload, session, writePayload])

  const pastePayload = useCallback(
    (payload: ParsedCanvasDocument, offset: number) => {
      if (!payload.ui.nodes.length) return
      const cloned = cloneSubgraph(payload.ui.nodes, payload.ui.edges, offset)
      const { nodes: nextNodes, edges: nextEdges } = cloned
      for (const address of Object.keys(payload.networkConfiguration.ports)) {
        const [nodeId, portId] = parsePortKey(address)
        if (cloned.nodeIds[nodeId])
          cloned.portAddresses[address] = portKey(
            cloned.nodeIds[nodeId],
            cloned.remapPort(nodeId, portId)!,
          )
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
        useSettingsStore.getState().setEnvironment(payload.environment)
        useGlobalResourceTable.getState().restore(payload.registry)
        useCanvasStore.getState().setNetworkConfiguration({
          ...current,
          ports: { ...current.ports, ...copied.ports },
          machines: { ...current.machines, ...copied.machines },
        })
        nextNodes.forEach(node => {
          if (node.type === 'recipeNode' && node.data) {
            const recipe = cloned.recipes[node.id]
            if (!recipe) throw new Error(`Missing cloned recipe: ${node.id}`)
            useRecipeStore.getState().setRecipe(node.id, recipe)
          }
        })
        setNodes(mergedNodes)
        setEdges(mergedEdges)
        useCanvasStore
          .getState()
          .setGroups([
            ...useCanvasStore.getState().groups,
            ...cloneNodeGroups(payload.ui.groups ?? [], cloned.nodeIds),
          ])
      })
      nodesRef.current = mergedNodes
      edgesRef.current = mergedEdges
    },
    [edgesRef, nodesRef, setEdges, setNodes, commitEdit],
  )

  const handlePaste = useCallback(async () => {
    pending.current?.controller.abort()
    const paste = session.beginPaste(getDocumentIdentity())
    const controller = new AbortController()
    const isCurrent = () =>
      !controller.signal.aborted && session.isPasteCurrent(paste, getDocumentIdentity())
    const operation: NonNullable<typeof pending.current> = { controller, isCurrent }
    pending.current = operation
    let choices: ClipboardPasteChoices = {},
      accepted: string | undefined
    let previous: ClipboardPastePlan | undefined
    const updatePlan = (input: unknown) => {
      const plan = planClipboardPaste(input, pasteTarget())
      if (previous) {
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
        if (navigator.clipboard?.readText) text = await navigator.clipboard.readText()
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
        verify: () => {
          if (!isCurrent()) {
            controller.abort()
            throw new DOMException('Paste cancelled', 'AbortError')
          }
        },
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
              const finish = () => {
                controller.signal.removeEventListener('abort', finish)
                operation.refresh = undefined
                if (pending.current === operation) setPasteReview(null)
                resume()
              }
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
                    onChange: next => {
                      choices = next
                      refresh()
                    },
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
                    onCancel: () => controller.abort(),
                  })
                } catch (failure) {
                  if (isCurrent())
                    alert(failure instanceof Error ? failure.message : String(failure))
                  controller.abort()
                }
              }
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

  const handleCut = useCallback(async () => {
    const identity = getDocumentIdentity()
    const cut = session.beginCut(identity, captureCutSnapshot(nodesRef, edgesRef))
    // A pending cut owns these exact objects, never a later selection or draft.
    const isCurrent = () =>
      session.isCutCurrent(cut, getDocumentIdentity(), captureCutSnapshot(nodesRef, edgesRef))
    const payload = buildCopyPayload()
    if (!payload) {
      session.cancelCut(cut)
      return
    }
    if (!(await writePayload(cut, payload))) {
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
    dismissPasteNotice: () => setPasteNotice(null),
    handleCopy,
    handlePaste,
    handleCut,
    handleDuplicate,
  }
}
