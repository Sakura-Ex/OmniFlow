import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Edge, ReactFlowInstance, Viewport } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { selectNonGeometryNodes } from '@/features/canvas/flowNodeAdapter'
import { useWorkspacePreferences } from './workspacePreferences'

/** Existing object editors presented within the property panel. */
export type PropertySection = 'recipe' | 'boundaries' | 'resources'
/** One inspected selection; no duplicate graph or draft state is stored here. */
export type PropertyTarget = { id: string | null; section: PropertySection; selection: string }

/** Selection identity is insensitive to graph ordering and derived data.
 * @param nodes - Current canvas nodes.
 * @param edges - Current canvas edges.
 * @returns Canonical selected object identities.
 */
export function workspaceSelection(nodes: Node[], edges: Edge[]): string {
  return JSON.stringify([
    nodes
      .filter(node => node.selected)
      .map(node => node.id)
      .sort(),
    edges
      .filter(edge => edge.selected)
      .map(edge => edge.id)
      .sort(),
  ])
}

/** Keep the chosen editor where supported, without replacing its preference on fallback.
 * @param preferred - Last explicitly chosen editor section.
 * @param nodeType - New selection's node type, absent for empty or mixed selections.
 * @returns A section supported by the selected object.
 */
export function compatiblePropertySection(
  preferred: PropertySection,
  nodeType?: string,
): PropertySection {
  if (preferred === 'recipe' && nodeType === 'recipeNode') return preferred
  if (preferred === 'resources' && (nodeType === 'sourceNode' || nodeType === 'targetNode'))
    return preferred
  return 'boundaries'
}

/** Coordinate selection and view state while keeping the canvas instance mounted.
 * @param options - Current graph, guarded navigation and node editor activation.
 * @param options.nodes - Current authoritative nodes.
 * @param options.edges - Current authoritative edges.
 * @param options.flow - Mounted canvas instance for view navigation.
 * @param options.request - Resolve the current draft before navigation.
 * @param options.activate - Activate the domain editor for a selected object.
 * @returns Panel, property target and explicit viewport navigation actions.
 */
export function useWorkspace({
  nodes,
  edges,
  flow,
  request,
  activate,
}: {
  nodes: Node[]
  edges: Edge[]
  flow: React.RefObject<ReactFlowInstance | null>
  /**
   * Request authority to edit while an editor draft may be active.
   * @param action - Action to execute after authorization.
   * @param cancel - Optional cancellation handler.
   */
  request: (action: () => void, cancel?: () => void) => void
  /**
   * Activate the editor for a canvas node.
   * @param id - Node identifier.
   * @param section - Requested editor panel section.
   */
  activate: (id: string | null, section: PropertySection) => void
}) {
  const setSelection = useCanvasStore(state => state.setSelection)
  const panels = useWorkspacePreferences()
  const { setPanels } = panels
  const [target, setTarget] = useState<PropertyTarget>({
    id: null,
    section: 'boundaries',
    selection: '',
  })
  const [expanded, setExpanded] = useState(false)
  const [recipeWindow, setRecipeWindow] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [canReturn, setCanReturn] = useState(false)
  const [focusToken, setFocusToken] = useState(0)
  const preferredSection = useRef<PropertySection>('boundaries')
  const pendingFocus = useRef<'editor' | 'trigger' | null>(null)
  const editorTrigger = useRef<HTMLElement | null>(null)
  const previousView = useRef<Viewport | null>(null)
  const activateRef = useRef(activate)
  useLayoutEffect(() => {
    activateRef.current = activate
  }, [activate])
  useLayoutEffect(() => {
    const destination = pendingFocus.current
    if (!destination) return
    pendingFocus.current = null
    // The leave dialog restores its own trigger during cleanup. Focus the accepted
    // destination after that cleanup, once its editor has mounted and registered.
    const frame = requestAnimationFrame(() => {
      if (destination === 'trigger') {
        const fallback = document.querySelector<HTMLElement>('[data-workspace-properties-toggle]')
        const trigger = editorTrigger.current
        if (trigger?.isConnected && !trigger.closest('[hidden], [inert]'))
          trigger.focus({ preventScroll: true })
        // Pointer activation need not focus the clicked control. A captured body,
        // removed node button or hidden trigger must not strand keyboard focus.
        if (!trigger || document.activeElement !== trigger) fallback?.focus({ preventScroll: true })
        return
      }
      const panel = document.querySelector<HTMLElement>('[data-workspace-properties]:not([hidden])')
      const field = panel?.querySelector<HTMLElement>(
        '[data-workspace-initial-focus], input:not([disabled]):not([type="hidden"]):not([role="combobox"]), textarea:not([disabled]), select:not([disabled])',
      )
      ;(field ?? panel)?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [focusToken])
  const selectionNodes = selectNonGeometryNodes({ nodes })
  const selection = useMemo(
    () => workspaceSelection(selectionNodes, edges),
    [selectionNodes, edges],
  )
  /**
   * Check whether the browser uses the narrow viewport layout.
   * @returns Whether the viewport is at most 1100 pixels wide.
   */
  const narrow = () => window.matchMedia('(max-width: 1100px)').matches
  /**
   * Select the given node in the workspace.
   * @param id - Canvas node identifier.
   */
  const select = useCallback(
    (id: string) => {
      setSelection({ type: 'explicit', nodeIds: [id], edgeIds: [] })
    },
    [setSelection],
  )
  /**
   * Restore the complete graph selection recorded before a guarded transition.
   * @param encoded - JSON tuple of selected node identifiers and selected edge identifiers.
   */
  const restoreSelection = useCallback(
    (encoded: string) => {
      const [nodeIds, edgeIds] = JSON.parse(encoded || '[[],[]]') as [string[], string[]]
      setSelection({ type: 'explicit', nodeIds, edgeIds })
    },
    [setSelection],
  )
  useEffect(() => {
    if (!panels.properties || selection === target.selection) return
    const [ids, edgeIds] = JSON.parse(selection) as [string[], string[]]
    const id = ids.length === 1 && edgeIds.length === 0 ? (ids[0] ?? null) : null
    // ReactFlow has already changed live selection. Keep the accepted editor's
    // targets current while it saves/discards, including repeated pending events.
    restoreSelection(target.selection)
    request(
      () => {
        // A later ReactFlow selection event must not replace an already pending navigation.
        restoreSelection(selection)
        const section = compatiblePropertySection(
          preferredSection.current,
          useCanvasStore.getState().nodes.find(node => node.id === id)?.type,
        )
        setRecipeWindow(false)
        setTarget({ id, section, selection })
        activateRef.current(id, section)
      },
      () => restoreSelection(target.selection),
    )
  }, [selection, panels.properties, target.selection, request, restoreSelection])

  useEffect(() => {
    const media = window.matchMedia('(max-width: 1100px)')
    /** Adapt the workspace panel presentation when the screen width changes. */
    const adapt = () => {
      const current = useWorkspacePreferences.getState()
      if (media.matches && current.objects && current.properties)
        current.setPanels({ objects: false })
    }
    adapt()
    media.addEventListener('change', adapt)
    return () => media.removeEventListener('change', adapt)
  }, [])

  /**
   * Show a node’s properties with the requested section and presentation.
   * @param id - Canvas node identifier.
   * @param requestedSection - Editor section to show on opening.
   * @param presentation - Requested panel presentation.
   */
  const openProperties = useCallback(
    (
      id: string | null,
      requestedSection?: PropertySection,
      presentation: 'sidebar' | 'window' = 'sidebar',
    ) => {
      // Capture before the draft guard opens a modal, and keep the original external
      // trigger when switching tabs inside an already-open property panel.
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const inPanel = Boolean(active?.closest('[data-workspace-properties]'))
      const trigger =
        !inPanel && active?.matches('button, a[href], input, textarea, select, [tabindex]')
          ? active
          : null
      request(() => {
        if (requestedSection) preferredSection.current = requestedSection
        const section = compatiblePropertySection(
          preferredSection.current,
          useCanvasStore.getState().nodes.find(node => node.id === id)?.type,
        )
        const selected = id ? JSON.stringify([[id], []]) : selection
        if (id) select(id)
        setRecipeWindow(section === 'recipe' && presentation === 'window')
        setTarget({ id, section, selection: selected })
        activateRef.current(id, section)
        setPanels({ properties: true, ...(narrow() ? { objects: false } : {}) })
        if (!inPanel) editorTrigger.current = trigger
        pendingFocus.current = 'editor'
        setFocusToken(value => value + 1)
      })
    },
    [request, select, selection, setPanels],
  )
  /**
   * Close the Properties panel through the draft guard.
   * @returns {void}
   */
  const closeProperties = () =>
    request(() => {
      setRecipeWindow(false)
      activateRef.current(null, 'boundaries')
      panels.setPanels({ properties: false })
      pendingFocus.current = 'trigger'
      setFocusToken(value => value + 1)
    })
  /** Toggle the Objects panel through the workspace selection flow. */
  const toggleObjects = () => {
    const opening = !panels.objects
    /** Update Objects panel visibility from the latest state. */
    const apply = () => {
      if (opening && narrow()) activateRef.current(null, 'boundaries')
      panels.setPanels({ objects: opening, ...(opening && narrow() ? { properties: false } : {}) })
    }
    if (opening && narrow() && panels.properties) request(apply)
    else apply()
  }
  /**
   * Navigate to canvas nodes while retaining the original viewport.
   * @param target - One node identifier or several node identifiers.
   * @param padding - Padding around the framed nodes.
   * @param viewport - Viewport to use instead of fitting around the located nodes.
   */
  const locateNodes = (target: string | string[], padding: number, viewport?: Viewport) => {
    const instance = flow.current
    const currentNodes = useCanvasStore.getState().nodes
    const matches =
      typeof target === 'string'
        ? currentNodes.find(node => node.id === target)
        : currentNodes.filter(node => target.includes(node.id))
    const members = Array.isArray(matches) ? matches : matches ? [matches] : []
    if (!instance || !members.length) return
    previousView.current ??= instance.getViewport()
    setCanReturn(true)
    if (viewport) instance.setViewport(viewport)
    else void instance.fitView({ nodes: members, padding, maxZoom: 1 })
  }
  /**
   * Locate one canvas node.
   * @param id - Canvas node identifier.
   * @returns {void}
   */
  const locate = (id: string) => locateNodes(id, 0.6)
  /**
   * Select the given set of nodes on the canvas.
   * @param ids - Identifiers of nodes to select.
   * @returns {void}
   */
  const selectMany = (ids: string[]) =>
    request(() => {
      setSelection({ type: 'explicit', nodeIds: ids, edgeIds: [] })
    })
  /**
   * Locate multiple nodes and retain the previous viewport.
   * @param ids - Identifiers of nodes to frame.
   * @param viewport - Viewport to use instead of fitting around the located nodes.
   * @returns {void}
   */
  const locateMany = (ids: string[], viewport?: Viewport) => locateNodes(ids, 0.3, viewport)
  /** Restore the viewport recorded before locating nodes. */
  const returnView = () => {
    if (previousView.current) flow.current?.setViewport(previousView.current)
    previousView.current = null
    setCanReturn(false)
  }
  /** Reset selection, editors, focus, and the saved inspection viewport for a new document. */
  const reset = useCallback(() => {
    preferredSection.current = 'boundaries'
    pendingFocus.current = null
    editorTrigger.current = null
    previousView.current = null
    setCanReturn(false)
    setGeneration(value => value + 1)
    setExpanded(false)
    setRecipeWindow(false)
    restoreSelection('[[],[]]')
    setTarget({ id: null, section: 'boundaries', selection: '[[],[]]' })
    activateRef.current(null, 'boundaries')
  }, [restoreSelection])
  return {
    ...panels,
    target,
    expanded,
    setExpanded,
    recipeWindow,
    setRecipeWindow,
    generation,
    openProperties,
    closeProperties,
    toggleObjects,
    /**
     * Update selection from a workspace browser entry.
     * @param id - Canvas node identifier.
     * @returns {void}
     */
    select: (id: string) => request(() => select(id)),
    selectMany,
    locateMany,
    locate,
    returnView,
    canReturn,
    reset,
  }
}
