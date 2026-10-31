import { runAuthorizedDocumentOperation } from '@/app/document/authorizedDocumentOperation'
import type { GraphNode as RFNode } from '@/common/types/graphNode'
import { PanelTabs } from '@/app/workspace/PanelTabs'
import { useTranslation } from '@/common/i18n'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { useDocumentSession } from '@/app/document/useDocumentSession'
import { LocalDocumentsDialog } from '@/app/workspace/LocalDocumentsDialog'
import { Icon } from '@/common/components/Icon'
import {
  PlanningEditorProvider,
  BoundaryCommitProvider,
  BoundaryBatchCommitProvider,
} from '@/features/calculation/contexts/PlanningEditorContext'
import { replaceEndpointBoundaries } from '@/features/calculation/endpointBoundary'
import type { Boundary } from '@/features/calculation/networkConfig'
import { applyDocumentSnapshot } from '@/features/file-io/replaceDocument'
import type { PersistedCanvasDocument } from '@/features/file-io/canvasDocument'
import { ScenarioDialog } from '@/app/workspace/ScenarioDialog'
import { RecoverySnapshotsDialog } from '@/app/workspace/RecoverySnapshotsDialog'
import { FitLoadedGraph } from '@/features/canvas/components/FitLoadedGraph'
import { ProductHelpDialog } from '@/app/components/ProductHelpDialog'
import { ConstructionReportDialog } from '@/app/workspace/ConstructionReportDialog'
import { ExampleDialog } from '@/app/workspace/ExampleDialog'
import { ParameterScanDialog } from '@/app/workspace/ParameterScanDialog'
import { ConstraintTrialDialog } from '@/app/workspace/ConstraintTrialDialog'
import { ProblemBrowser } from '@/app/workspace/ProblemBrowser'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactFlow, {
  Background,
  BackgroundVariant,
  Controls,
  ControlButton,
  useReactFlow,
  useStore,
  useUpdateNodeInternals,
  type ReactFlowInstance,
  type Edge as RFEdge,
} from 'reactflow'
import { nodeTypes, edgeTypes } from '@/features/canvas/canvas.flowConfig'
import { CoreResultSummary } from '@/features/canvas/components/CoreResultSummary'
import { GroupFrames } from '@/features/canvas/components/GroupFrames'
import { groupFrames } from '@/features/canvas/groupFrames'
import { presentFlowEdges, presentFlowNodes } from '@/features/canvas/flowPresentation'
import { RecipeEditorProvider } from '@/features/recipe/contexts/RecipeEditorContext'
import { EndpointEditorProvider } from '@/features/canvas/contexts/EndpointEditorContext'
import { NodeDataProvider } from '@/features/canvas/contexts/NodeDataContext'
import { useCanvasState } from '@/features/canvas/hooks/useCanvasState'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { useTheme } from '@/hooks/useTheme'
import { useClickOutside } from '@/hooks/useClickOutside'
import { useCanvasOperations } from '@/features/canvas/hooks/useCanvasOperations'
import { useClipboard } from '@/features/file-io/hooks/useClipboard'
import { useEdgeDisplayStore } from '@/features/settings/edgeDisplay.store'
import { useFileIO } from '@/features/file-io/hooks/useFileIO'
import { useKeyboardShortcuts } from '@/features/canvas/hooks/useKeyboardShortcuts'
import { useNodeEditor } from '@/app/editors/useNodeEditor'
import type { EditorFailure } from '@/app/editors/editorCommit'
import { useCalculation } from '@/features/calculation/hooks/useCalculation'
import { useNodeOperations } from '@/features/recipe/hooks/useNodeOperations'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import {
  arrangeNodes,
  type ManualLayoutAction,
  type LayoutFailure,
} from '@/features/canvas/manualLayout'
import {
  arrangeProduction,
  type ProductionLayoutDirection,
} from '@/features/canvas/productionLayout'
import { createGroupActions } from '@/app/workspace/groupActions'
import { MenuBar } from '@/app/components/MenuBar'
import { SettingsPage } from '@/app/components/SettingsPage'
import { ShortcutHelp } from '@/app/components/ShortcutHelp'
import {
  initialNodes,
  initialEdges,
  initialConfiguration,
  initialEnvironment,
} from '@/features/canvas/canvas.initialState'
import { normalizeCanvasNode } from '@/features/canvas/canvas.validators'
import { ObjectBrowser } from '@/features/canvas/components/ObjectBrowser'
import { RecipeLibraryPanel } from '@/features/recipe-library/RecipeLibraryPanel'
import type { RecipeInstantiationPlan } from '@/features/recipe-library/instantiation'
import { instantiateLibrarySelection as applyLibrarySelection } from '@/app/document/instantiateLibrarySelection'
import { useEditorGuard } from '@/app/workspace/useEditorGuard'
import { DraftLeaveDialog } from '@/app/workspace/DraftLeaveDialog'
import { ClipboardPasteDialog } from '@/app/workspace/ClipboardPasteDialog'
import { NetworkTraceDialog } from '@/app/workspace/NetworkTraceDialog'
import { NetworkOverviewPanel } from '@/app/workspace/NetworkOverviewPanel'
import { RecipeSupplyDialog } from '@/app/workspace/RecipeSupplyDialog'
import type { RecipeSupplyAddress } from '@/features/recipe-library/recipeSupply'
import { useNetworkInspection } from '@/app/workspace/useNetworkInspection'
import { useProblemLocation } from '@/app/workspace/useProblemLocation'
import type { ProblemLocation } from '@/features/calculation/problemLocation'
import { inspectionViewport } from '@/app/workspace/inspectionViewport'
import { NetworkInspectorProvider } from '@/features/calculation/contexts/NetworkInspectorContext'
import type { NetworkTraceMode } from '@/features/calculation/networkTrace'
import { useWorkspace } from '@/app/workspace/useWorkspace'
import { WorkspaceProperties } from '@/app/workspace/WorkspaceProperties'
import workspaceStyles from '@/app/workspace/Workspace.module.css'
import './App.css'

const defaultEdgeOptions = {
  type: 'default',
  style: { stroke: 'var(--edge-default)', strokeWidth: 2 },
  interactionWidth: 20,
}
const fitViewOptions = { padding: 0.2 }
const proOptions = { hideAttribution: true }
const STORAGE_KEY = 'omniflow.canvas.v1'

/** Localize v11 controls while preserving ReactFlow zoom-limit behavior.
 * @returns Canvas controls subscribed to the current viewport and UI language.
 */
function LocalizedFlowControls() {
  const { t } = useTranslation()
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const minZoomReached = useStore(state => state.transform[2] <= state.minZoom)
  const maxZoomReached = useStore(state => state.transform[2] >= state.maxZoom)
  return (
    <Controls position="bottom-right" showZoom={false} showFitView={false} showInteractive={false}>
      <ControlButton
        className="react-flow__controls-zoomin"
        title={t('shell.zoomIn')}
        aria-label={t('shell.zoomIn')}
        disabled={maxZoomReached}
        onClick={() => {
          void zoomIn()
        }}
      >
        <Icon name="plus" />
      </ControlButton>
      <ControlButton
        className="react-flow__controls-zoomout"
        title={t('shell.zoomOut')}
        aria-label={t('shell.zoomOut')}
        disabled={minZoomReached}
        onClick={() => {
          void zoomOut()
        }}
      >
        <Icon name="minus" />
      </ControlButton>
      <ControlButton
        className="react-flow__controls-fitview"
        title={t('action.fitView')}
        aria-label={t('action.fitView')}
        onClick={() => {
          void fitView()
        }}
      >
        <Icon name="fitView" />
      </ControlButton>
    </Controls>
  )
}

/**
 * Bridge component that exposes the ReactFlow `updateNodeInternals` function
 * via a callback so parent components can invoke it imperatively.
 *
 * @param _ - Component props.
 * @param _.onReady - Callback receiving the `updateNodeInternals` function.
 * @returns A null render.
 */
function UpdateInternalsBridge({ onReady }: { onReady: (fn: (nodeId: string) => void) => void }) {
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    onReady(updateNodeInternals)
  }, [updateNodeInternals, onReady])
  return null
}

/**
 * Root application component.
 * Renders the ReactFlow canvas, menu bar, system HUD, modals (recipe editor / endpoint editor),
 * and wires up all state management, keyboard shortcuts, undo/redo, clipboard, file I/O,
 * and calculation logic.
 *
 * @returns Rendered JSX element for the entire application shell.
 */
export default function App() {
  const { t, locale } = useTranslation()
  const [editorError, setEditorError] = useState<EditorFailure | null>(null)
  const networkInspection = useNetworkInspection()
  const problemLocation = useProblemLocation()
  const {
    nodes,
    setNodes: _setNodes,
    onNodesChange,
    edges,
    setEdges: _setEdges,
    onEdgesChange,
    nodesRef,
    edgesRef,
  } = useCanvasState(initialNodes, initialEdges, initialConfiguration, initialEnvironment)
  const setNodes = useCallback((value: RFNode[]) => _setNodes(value), [_setNodes])
  const setEdges = useCallback((value: RFEdge[]) => _setEdges(value), [_setEdges])
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [traceMode, setTraceMode] = useState<NetworkTraceMode | null>(null)
  const [traceViewport, setTraceViewport] = useState({ x: 0, y: 0, zoom: 1 })
  const [includeGlobalBus, setIncludeGlobalBus] = useState(false)
  const [showResults, setShowResults] = useState(true)
  const showEdgeLabels = useEdgeDisplayStore(state => state.showLabels)
  const [layoutFailure, setLayoutFailure] = useState<LayoutFailure | null>(null)
  const calculationStatus = useCanvasStore(state => state.calculationStatus)
  const isDirty = useCanvasStore(state => state.isDirty)
  const groups = useCanvasStore(state => state.groups)
  const selectedNodeIds = nodes.filter(node => node.selected).map(node => node.id)
  const selectedGroup = groups.find(
    group =>
      group.nodeIds.length > 0 &&
      group.nodeIds.length === selectedNodeIds.length &&
      group.nodeIds.every(id => selectedNodeIds.includes(id)),
  )
  const displayedNodes = useMemo(
    () => presentFlowNodes(nodes, networkInspection.nodeIds, problemLocation.nodeIds),
    [nodes, networkInspection.nodeIds, problemLocation.nodeIds],
  )
  const displayedEdges = useMemo(
    () => presentFlowEdges(edges, networkInspection.edgeIds, problemLocation.edgeIds, locale),
    [edges, networkInspection.edgeIds, problemLocation.edgeIds, locale],
  )
  const { theme, toggleTheme } = useTheme()
  const [showSettings, setShowSettings] = useState(false)
  const [browserTab, setBrowserTab] = useState<'production' | 'recipes'>('production')
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const reactFlowRef = useRef<ReactFlowInstance | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const updateNodeInternalsRef = useRef<((nodeId: string) => void) | null>(null)
  const updateNodeInternals = useCallback((nodeId: string) => {
    updateNodeInternalsRef.current?.(nodeId)
  }, [])

  const { takeSnapshot, commitEdit, clearHistory, undo, redo, canUndo, canRedo } = useUndoRedo({
    setNodes,
    setEdges,
  })
  const commitBoundaries = useCallback(
    (nodeId: string, boundaries: Record<string, Boundary>) => {
      const canvas = useCanvasStore.getState()
      if (!canvas.nodes.some(node => node.id === nodeId)) return
      const next = replaceEndpointBoundaries(canvas.networkConfiguration, nodeId, boundaries)
      if (JSON.stringify(next) === JSON.stringify(canvas.networkConfiguration)) return
      takeSnapshot()
      canvas.setNetworkConfiguration(next)
    },
    [takeSnapshot],
  )

  const commitBoundary = useCallback(
    (nodeId: string, portId: string, boundary: Boundary) => {
      commitBoundaries(nodeId, { [portId]: boundary })
    },
    [commitBoundaries],
  )

  const { lastSystemInputs, lastSystemOutputs, resetSystemStats, handleCalculate } =
    useCalculation()

  const starterCalculation = useRef(false)
  useEffect(() => {
    if (starterCalculation.current) return
    const timer = window.setTimeout(() => {
      starterCalculation.current = true
      if (useCanvasStore.getState().canvasId !== null) return
      void handleCalculate()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [handleCalculate])

  const getViewportCenter = useCallback((): { x: number; y: number } => {
    const instance = reactFlowRef.current
    if (!instance) return { x: 300, y: 200 }
    const container = document.querySelector<HTMLElement>('.react-flow')
    if (!container) return { x: 300, y: 200 }
    const rect = container.getBoundingClientRect()
    return instance.screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    })
  }, [])

  const {
    isValidConnection,
    onConnect,
    onEdgeDoubleClick,
    handleAddSource,
    handleAddSplitter,
    handleAddFurnace,
    handleAddCustomRecipe,
    handleAddTarget,
    handleClear,
    handleDeleteSelected,
    handleDeleteSelectedEdges,
    handleDeleteSelectedNodes,
    handleSelectAll,
    handleClearSelection,
  } = useCanvasOperations({
    setNodes,
    setEdges,
    takeSnapshot,
    getViewportCenter,
  })

  const backgroundDotColor = 'var(--canvas-dot)'

  const guard = useEditorGuard()
  const {
    markSaved,
    confirmReplace,
    getDocumentIdentity,
    markOpened,
    invalidateDocumentIdentity,
    recoveryError,
    retryRecovery,
  } = useDocumentSession()
  const {
    handleCopy,
    handlePaste,
    handleCut,
    handleDuplicate,
    pasteReview,
    pasteNotice,
    dismissPasteNotice,
  } = useClipboard({
    nodesRef,
    edgesRef,
    setNodes: _setNodes,
    setEdges: _setEdges,
    commitEdit,
    onDeleteSelected: handleDeleteSelected,
    getDocumentIdentity,
    requestDocumentEdit: guard.request,
    runDocumentOperation: operation =>
      runAuthorizedDocumentOperation(guard.request, {
        ...operation,
        signal: operation.signal
          ? AbortSignal.any([operation.signal, guard.getSignal()])
          : guard.getSignal(),
      }),
  })

  const {
    editingNode,
    handleEditNode,
    handleCloseEditor,
    handleSaveEditor,
    editingEndpoint,
    handleEditEndpoint,
    handleCloseEndpointEditor,
    handleSaveEndpoint,
  } = useNodeEditor({ setNodes, commitEdit, updateNodeInternals, onError: setEditorError })
  const instantiateLibrarySelection = async (plan: RecipeInstantiationPlan): Promise<void> => {
    await applyLibrarySelection(plan, { guard, getDocumentIdentity, commit: commitEdit })
    void reactFlowRef.current?.fitView({ nodes: plan.nodes, padding: 0.3, maxZoom: 1 })
  }
  const handleManualLayout = (action: ManualLayoutAction) =>
    guard.request(() => {
      const canvas = useCanvasStore.getState()
      const result = arrangeNodes(canvas.nodes, action)
      if (!result.ok) {
        setLayoutFailure(result.reason)
        return
      }
      setLayoutFailure(null)
      commitEdit(() => canvas.setNodes(result.nodes))
    })
  const handleProductionLayout = (direction: ProductionLayoutDirection, byGroup = false) =>
    guard.request(() => {
      const canvas = useCanvasStore.getState()
      const result = arrangeProduction(
        canvas.nodes,
        canvas.edges,
        reactFlowRef.current?.getNodes(),
        { direction, ...(byGroup && { groups: canvas.groups }) },
      )
      if (!result.ok) {
        setLayoutFailure(result.reason)
        return
      }
      setLayoutFailure(null)
      commitEdit(() => canvas.setNodes(result.nodes))
    })
  const requestGroup = createGroupActions({
    request: guard.request,
    getDocumentIdentity,
    commit: commitEdit,
    onRejected: reason => {
      if (reason === 'conflict' || reason === 'missing') window.alert(t(`workspace.${reason}`))
    },
  })
  const handleGroup = (action: 'create' | 'rename' | 'ungroup') => {
    const canvas = useCanvasStore.getState()
    const ids = canvas.nodes.filter(node => node.selected).map(node => node.id)
    const group = canvas.groups.find(
      item =>
        item.nodeIds.length > 0 &&
        item.nodeIds.length === ids.length &&
        item.nodeIds.every(id => ids.includes(id)),
    )
    if (action === 'create' ? !ids.length : !group) return
    const intent =
      action === 'create'
        ? { kind: action, name: '' }
        : action === 'rename'
          ? { kind: action, groupId: group!.id, name: '' }
          : { kind: action, groupId: group!.id }
    requestGroup(intent, {
      selectionSensitive: true,
      resolveName:
        action === 'ungroup'
          ? undefined
          : () => window.prompt(t('workspace.groupName'), action === 'rename' ? group!.name : ''),
    })
  }
  const workspace = useWorkspace({
    nodes,
    edges,
    flow: reactFlowRef,
    request: guard.request,
    activate: (id, section) => {
      setEditorError(null)
      handleCloseEditor()
      handleCloseEndpointEditor()
      const node = useCanvasStore.getState().nodes.find(item => item.id === id)
      if (!node) return
      if (section === 'recipe' && node.type === 'recipeNode') handleEditNode(node.id)
      if (section === 'resources' && (node.type === 'sourceNode' || node.type === 'targetNode'))
        handleEditEndpoint(node.id, node.type === 'sourceNode' ? 'source' : 'target', node.data)
    },
  })
  const openPlanning = (id?: string) =>
    id ? workspace.openProperties(id, 'boundaries') : guard.request(() => setShowSettings(true))
  const propertyNode = nodes.find(node => node.id === workspace.target.id)

  const { updateNodeData, autoFillEndpoints, handleAutoFillSelected } = useNodeOperations({
    nodesRef,
    edgesRef,
    setNodes: _setNodes,
    setEdges: _setEdges,
    takeSnapshot,
    lastSystemInputs,
    lastSystemOutputs,
  })

  const resetWorkspace = workspace.reset
  const resetGuard = guard.reset
  const closeNetworkInspection = networkInspection.close
  const clearProblemLocation = problemLocation.clear
  const onLoaded = useCallback(
    (snapshot: Parameters<typeof markSaved>[0]) => {
      markOpened()
      markSaved(snapshot)
      clearHistory()
      resetGuard()
      resetWorkspace()
      closeNetworkInspection()
      clearProblemLocation()
    },
    [
      markSaved,
      markOpened,
      clearHistory,
      resetWorkspace,
      resetGuard,
      closeNetworkInspection,
      clearProblemLocation,
    ],
  )
  const {
    handleSaveCanvas,
    handleSaveAs,
    handleOpenLocalDocument,
    activeDocumentName,
    handleNewCanvas,
    handleLoadExample,
    handleLoadCanvas,
    handleExportJson,
    handleImportClick,
    handleImportJson,
  } = useFileIO({
    storageKey: STORAGE_KEY,
    fileInputRef,
    nodesRef,
    edgesRef,
    setNodes,
    setEdges,
    commitEdit,
    confirmReplace,
    onLoaded,
    onSaved: markSaved,
    getDocumentIdentity,
    requestDocumentEdit: (action, cancel) =>
      guard.request(action, reason => {
        if (reason === 'cancelled' || reason === 'save-failed' || reason === 'discard-failed')
          setLocalDocumentMode(null)
        cancel?.()
      }),
    runDocumentOperation: operation =>
      runAuthorizedDocumentOperation(
        (action, cancel, signal) =>
          guard.request(
            action,
            reason => {
              if (reason === 'cancelled' || reason === 'save-failed' || reason === 'discard-failed')
                setLocalDocumentMode(null)
              cancel?.(reason)
            },
            signal,
          ),
        {
          ...operation,
          signal: operation.signal
            ? AbortSignal.any([operation.signal, guard.getSignal()])
            : guard.getSignal(),
        },
      ),
    normalizeCanvasNode,
    resetSystemStats,
  })

  useKeyboardShortcuts({
    takeSnapshot,
    undo: () => guard.request(undo),
    redo: () => guard.request(redo),
    handleSelectAll: () => guard.request(handleSelectAll),
    handleClearSelection: () => guard.request(handleClearSelection),
    handleCopy,
    handleCut: () => {
      guard.request(() => {
        void handleCut()
      })
    },
    handlePaste: () => {
      guard.request(() => {
        void handlePaste()
      })
    },
    handleDuplicate: () => guard.request(handleDuplicate),
    onDelete: () => guard.request(handleDeleteSelected),
    isEditing:
      workspace.recipeWindow ||
      guard.asking ||
      showSettings ||
      showShortcuts ||
      traceMode !== null ||
      openMenu !== null,
  })

  const handleFitView = useCallback(() => {
    reactFlowRef.current?.fitView({ padding: 0.2 })
  }, [])

  const handleMenuAction = useCallback((action: () => void) => {
    action()
    setOpenMenu(null)
  }, [])

  const handleCloseMenus = useCallback(() => {
    setOpenMenu(null)
  }, [])

  useClickOutside(menuRef, () => setOpenMenu(null))

  const [problemBrowserRequest, setProblemBrowserRequest] = useState(0)
  const [showScenarios, setShowScenarios] = useState(false)
  const [showRecovery, setShowRecovery] = useState(false)
  const [localDocumentMode, setLocalDocumentMode] = useState<'saveAs' | 'open' | 'recent' | null>(
    null,
  )
  const applySavedDocument = (document: PersistedCanvasDocument) => {
    nodesRef.current = applyDocumentSnapshot(document, commitEdit, {
      setNodes,
      setEdges,
      normalizeCanvasNode,
      resetSystemStats,
    })
    invalidateDocumentIdentity()
    edgesRef.current = useCanvasStore.getState().edges
    resetWorkspace()
    closeNetworkInspection()
    clearProblemLocation()
  }
  const [showExamples, setShowExamples] = useState(false)
  const [showConstructionReport, setShowConstructionReport] = useState(false)
  const [helpPage, setHelpPage] = useState<'guide' | 'about' | null>(null)
  const [loadedGraphToFit, setLoadedGraphToFit] = useState<RFNode[] | null>(null)
  const [showParameterScan, setShowParameterScan] = useState(false)
  const [trialLimit, setTrialLimit] = useState<string | null>(null)
  const [supplyTarget, setSupplyTarget] = useState<RecipeSupplyAddress | null>(null)
  const locateBrowserMembers = (ids: string[]) => {
    const measured = reactFlowRef.current?.getNodes() ?? []
    const selectedIds = new Set(ids)
    const members = measured.filter(node => selectedIds.has(node.id))
    const canvas = document.querySelector('.react-flow')?.getBoundingClientRect()
    const complete =
      members.length === selectedIds.size &&
      members.every(
        node =>
          !node.hidden &&
          Number.isFinite(node.width) &&
          node.width! > 0 &&
          Number.isFinite(node.height) &&
          node.height! > 0,
      )
    const groups = useCanvasStore
      .getState()
      .groups.filter(
        group => group.nodeIds.length > 0 && group.nodeIds.every(id => selectedIds.has(id)),
      )
    const outlines = groupFrames(groups, measured)
    const viewport =
      canvas && complete && outlines.length === groups.length
        ? inspectionViewport(
            members,
            {
              x: 16,
              y: 100,
              width: canvas.width - 32,
              height: canvas.height - 240,
            },
            outlines,
          )
        : undefined
    workspace.locateMany(ids, viewport)
  }

  const locateProblem = (evidence: Partial<ProblemLocation>) => {
    networkInspection.close()
    const location = problemLocation.locate(evidence)
    const canvas = document.querySelector('.react-flow')?.getBoundingClientRect()
    const notices = document.querySelector('.canvas-notices')?.getBoundingClientRect()
    const viewport =
      canvas && notices
        ? inspectionViewport(
            nodes.filter(node => location.nodeIds.includes(node.id)),
            {
              x: notices.right - canvas.left + 16,
              y: 84,
              width: canvas.right - notices.right - 32,
              height: canvas.height - 220,
            },
          )
        : undefined
    workspace.locateMany(location.nodeIds, viewport)
  }
  return (
    <DocumentEditProvider value={commitEdit}>
      <main className="app-shell" data-theme={theme}>
        <section className="canvas-shell">
          {showSettings && (
            <SettingsPage
              theme={theme}
              toggleTheme={toggleTheme}
              onClose={() => setShowSettings(false)}
            />
          )}
          {pasteReview && <ClipboardPasteDialog {...pasteReview} />}
          {guard.asking && (
            <DraftLeaveDialog
              saving={guard.saving}
              onSave={guard.save}
              onDiscard={guard.discard}
              onCancel={guard.cancel}
            />
          )}
          {showScenarios && (
            <ScenarioDialog
              request={guard.request}
              onClose={() => setShowScenarios(false)}
              onApply={snapshot => applySavedDocument(snapshot.document)}
            />
          )}
          {showRecovery && (
            <RecoverySnapshotsDialog
              operationSignal={guard.getSignal()}
              request={guard.request}
              getDocumentIdentity={getDocumentIdentity}
              onApply={applySavedDocument}
              onClose={() => setShowRecovery(false)}
            />
          )}
          {localDocumentMode && (
            <LocalDocumentsDialog
              key={localDocumentMode}
              mode={localDocumentMode}
              onSaveAs={handleSaveAs}
              onOpen={handleOpenLocalDocument}
              onOpenSavedSlot={handleLoadCanvas}
              onClose={() => setLocalDocumentMode(null)}
            />
          )}
          {helpPage && <ProductHelpDialog page={helpPage} onClose={() => setHelpPage(null)} />}
          {showConstructionReport && (
            <ConstructionReportDialog onClose={() => setShowConstructionReport(false)} />
          )}
          {supplyTarget && (
            <RecipeSupplyDialog
              address={supplyTarget}
              getPosition={getViewportCenter}
              onInstantiate={instantiateLibrarySelection}
              onClose={() => setSupplyTarget(null)}
            />
          )}
          {showExamples && (
            <ExampleDialog
              onClose={() => setShowExamples(false)}
              onLoad={id => {
                const loaded = handleLoadExample(id)
                if (loaded) setLoadedGraphToFit(useCanvasStore.getState().nodes)
                return loaded
              }}
            />
          )}
          {showParameterScan && <ParameterScanDialog onClose={() => setShowParameterScan(false)} />}
          {trialLimit !== null && (
            <ConstraintTrialDialog
              limitId={trialLimit || undefined}
              request={guard.request}
              onClose={() => setTrialLimit(null)}
            />
          )}
          {traceMode && (
            <NetworkTraceDialog
              mode={traceMode}
              includeGlobalBus={includeGlobalBus}
              viewport={traceViewport}
              request={guard.request}
              onClose={() => setTraceMode(null)}
            />
          )}
          {showShortcuts && <ShortcutHelp onClose={() => setShowShortcuts(false)} />}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            onChange={event => {
              const input = event.currentTarget
              guard.request(() => {
                void handleImportJson({ target: input } as React.ChangeEvent<HTMLInputElement>)
              })
            }}
            style={{ display: 'none' }}
          />
          <div className={workspaceStyles.workspace}>
            <aside
              className={workspaceStyles.sidebar}
              hidden={!workspace.objects}
              aria-label={t('workspace.objects')}
            >
              <PanelTabs
                id="workspace-browser"
                label={t('workspace.objects')}
                items={[
                  { value: 'production', label: t('workspace.production') },
                  { value: 'recipes', label: t('workspace.recipes') },
                ]}
                value={browserTab}
                onChange={setBrowserTab}
                trailing={
                  <button aria-label={t('canvas.close')} onClick={workspace.toggleObjects}>
                    <Icon name="close" />
                  </button>
                }
              />
              <div
                className={workspaceStyles.browserBody}
                hidden={browserTab !== 'production'}
                role="tabpanel"
                id="workspace-browser-panel-production"
                aria-labelledby="workspace-browser-tab-production"
              >
                <ObjectBrowser
                  key={workspace.generation}
                  onSelect={workspace.select}
                  onLocate={workspace.locate}
                  onReturn={workspace.returnView}
                  canReturn={workspace.canReturn}
                  onGroup={(action, onApplied) => requestGroup(action, { onApplied })}
                  onSelectMany={workspace.selectMany}
                  onLocateMany={locateBrowserMembers}
                />
              </div>
              <div
                className={workspaceStyles.browserBody}
                hidden={browserTab !== 'recipes'}
                role="tabpanel"
                id="workspace-browser-panel-recipes"
                aria-labelledby="workspace-browser-tab-recipes"
              >
                <RecipeLibraryPanel
                  onInstantiate={instantiateLibrarySelection}
                  getPosition={getViewportCenter}
                />
              </div>
            </aside>
            <div className={workspaceStyles.canvas}>
              <div className={workspaceStyles.canvasOverlay}>
                <MenuBar
                  isDirty={isDirty}
                  documentName={activeDocumentName}
                  canUndo={canUndo}
                  canRedo={canRedo}
                  hasCanvasContent={nodes.length > 0}
                  hasSelection={
                    nodes.some(node => node.selected) || edges.some(edge => edge.selected)
                  }
                  hasSelectedNodes={nodes.some(node => node.selected)}
                  selectedNodeCount={nodes.filter(node => node.selected).length}
                  onManualLayout={handleManualLayout}
                  onProductionLayout={handleProductionLayout}
                  onTraceSelection={mode =>
                    guard.request(() => {
                      setTraceViewport(
                        reactFlowRef.current?.getViewport() ?? { x: 0, y: 0, zoom: 1 },
                      )
                      setTraceMode(mode)
                    })
                  }
                  includeGlobalBus={includeGlobalBus}
                  onToggleGlobalBus={() => setIncludeGlobalBus(value => !value)}
                  onGroupSelection={() => handleGroup('create')}
                  onRenameGroup={() => handleGroup('rename')}
                  onUngroup={() => handleGroup('ungroup')}
                  hasSelectedGroup={Boolean(selectedGroup)}
                  hasSelectedEdges={edges.some(edge => edge.selected)}
                  hasSelectedRecipes={nodes.some(
                    node => node.selected && node.type === 'recipeNode',
                  )}
                  isCalculating={calculationStatus === 'running'}
                  status={{ kind: calculationStatus }}
                  showObjects={workspace.objects}
                  showProperties={workspace.properties}
                  onToggleObjects={workspace.toggleObjects}
                  onToggleProperties={() =>
                    workspace.properties
                      ? workspace.closeProperties()
                      : workspace.openProperties(
                          nodes.filter(n => n.selected).length === 1 &&
                            !edges.some(edge => edge.selected)
                            ? nodes.find(n => n.selected)!.id
                            : null,
                        )
                  }
                  onNewCanvas={() =>
                    guard.request(() => {
                      if (handleNewCanvas())
                        void reactFlowRef.current?.setViewport({ x: 0, y: 0, zoom: 1 })
                    })
                  }
                  showEdgeLabels={showEdgeLabels}
                  onToggleEdgeLabels={() => useEdgeDisplayStore.getState().toggle()}
                  onOpenExample={() => guard.request(() => setShowExamples(true))}
                  onOpenScenarios={() => setShowScenarios(true)}
                  onOpenRecovery={() => setShowRecovery(true)}
                  onSaveAs={() => guard.request(() => setLocalDocumentMode('saveAs'))}
                  onOpenRecent={() => guard.request(() => setLocalDocumentMode('recent'))}
                  onOpenConstructionReport={() =>
                    guard.request(() => setShowConstructionReport(true))
                  }
                  onOpenParameterScan={() => guard.request(() => setShowParameterScan(true))}
                  onOpenProblems={() => setProblemBrowserRequest(value => value + 1)}
                  onReturnView={workspace.returnView}
                  canReturnView={workspace.canReturn}
                  showResults={showResults}
                  onToggleResults={() => setShowResults(value => !value)}
                  onOpenShortcuts={() => setShowShortcuts(true)}
                  onOpenGuide={() => setHelpPage('guide')}
                  onOpenAbout={() => setHelpPage('about')}
                  handleInvertSelection={() => {
                    setNodes(nodes.map(node => ({ ...node, selected: !node.selected })))
                    setEdges(edges.map(edge => ({ ...edge, selected: !edge.selected })))
                  }}
                  handleFocusSelection={() => {
                    const selected = new Set(
                      nodes.filter(node => node.selected).map(node => node.id),
                    )
                    edges
                      .filter(edge => edge.selected)
                      .forEach(edge => {
                        selected.add(edge.source)
                        selected.add(edge.target)
                      })
                    void reactFlowRef.current?.fitView({
                      nodes: nodes.filter(node => selected.has(node.id)),
                      padding: 0.3,
                    })
                  }}
                  handleZoom100={() => {
                    void reactFlowRef.current?.zoomTo(1)
                  }}
                  menuRef={menuRef}
                  openMenu={openMenu}
                  setOpenMenu={setOpenMenu}
                  handleMenuAction={handleMenuAction}
                  handleSaveCanvas={() =>
                    guard.request(() => {
                      void handleSaveCanvas()
                    })
                  }
                  handleLoadCanvas={() => guard.request(() => setLocalDocumentMode('open'))}
                  handleExportJson={handleExportJson}
                  handleImportClick={() => guard.request(handleImportClick)}
                  undo={() => guard.request(undo)}
                  redo={() => guard.request(redo)}
                  handleCopy={handleCopy}
                  handleCut={() => {
                    guard.request(() => {
                      void handleCut()
                    })
                  }}
                  handlePaste={() => {
                    guard.request(() => {
                      void handlePaste()
                    })
                  }}
                  handleDuplicate={() => guard.request(handleDuplicate)}
                  handleSelectAll={() => guard.request(handleSelectAll)}
                  handleClearSelection={() => guard.request(handleClearSelection)}
                  handleDeleteSelected={() => guard.request(handleDeleteSelected)}
                  handleDeleteSelectedNodes={() => guard.request(handleDeleteSelectedNodes)}
                  handleDeleteSelectedEdges={() => guard.request(handleDeleteSelectedEdges)}
                  handleClear={() =>
                    guard.request(() => {
                      if (confirmReplace()) {
                        handleClear()
                        invalidateDocumentIdentity()
                        guard.reset()
                        workspace.reset()
                      }
                    })
                  }
                  handleAddSplitter={handleAddSplitter}
                  handleAddSource={handleAddSource}
                  handleAddFurnace={handleAddFurnace}
                  handleAddTarget={handleAddTarget}
                  handleAddCustomRecipe={handleAddCustomRecipe}
                  handleAutoFillSelected={() => guard.request(handleAutoFillSelected)}
                  handleFitView={handleFitView}
                  handleCalculate={handleCalculate}
                  onOpenSettings={() => guard.request(() => setShowSettings(true))}
                />

                <div className="canvas-notices">
                  {pasteNotice && (
                    <div className={workspaceStyles.clipboardNotice} role="status">
                      <span>
                        {t('clipboard.added', {
                          units: pasteNotice.addedUnits.join(', ') || '—',
                          prefixes: pasteNotice.addedPrefixes.join(', ') || '—',
                        })}
                      </span>
                      <button aria-label={t('clipboard.dismiss')} onClick={dismissPasteNotice}>
                        <Icon name="close" />
                      </button>
                    </div>
                  )}
                  {recoveryError && (
                    <div className="toast-error" role="alert">
                      <span>
                        {t('recovery.autoFailed')} {recoveryError}
                      </span>
                      <button onClick={retryRecovery}>{t('recovery.retry')}</button>
                    </div>
                  )}
                  {layoutFailure && (
                    <div className="toast-error" role="status">
                      {t(`layout.failure.${layoutFailure}`)}
                      <button aria-label={t('canvas.close')} onClick={() => setLayoutFailure(null)}>
                        <Icon name="close" />
                      </button>
                    </div>
                  )}

                  {problemLocation.location && (
                    <div className="problem-location" role="status">
                      <span>
                        {t('problem.highlightCount', {
                          nodes: problemLocation.nodeIds.size,
                          edges: problemLocation.edgeIds.size,
                        })}
                      </span>
                      <button onClick={problemLocation.clear}>{t('problem.clearHighlight')}</button>
                      <button disabled={!workspace.canReturn} onClick={workspace.returnView}>
                        {t('action.returnView')}
                      </button>
                    </div>
                  )}
                  <ProblemBrowser
                    key={problemBrowserRequest}
                    openRequest={problemBrowserRequest}
                    onLocate={locateProblem}
                    onTrial={id => setTrialLimit(id ?? '')}
                  />
                </div>
              </div>
              <CoreResultSummary
                showDetails={showResults}
                onShowDetails={() => setShowResults(true)}
              />
              {networkInspection.address && (
                <NetworkOverviewPanel
                  inspection={networkInspection}
                  onLocate={ids => {
                    const canvas = document.querySelector('.react-flow')?.getBoundingClientRect()
                    const panel = document
                      .querySelector('[data-network-inspector]')
                      ?.getBoundingClientRect()
                    const viewport =
                      canvas && panel
                        ? inspectionViewport(
                            nodes.filter(node => ids.includes(node.id)),
                            {
                              x: 16,
                              y: 84,
                              width: panel.left - canvas.left - 32,
                              height: canvas.height - 220,
                            },
                          )
                        : undefined
                    workspace.locateMany(ids, viewport)
                  }}
                  onReturn={workspace.returnView}
                  canReturn={workspace.canReturn}
                  onFindProducer={address => guard.request(() => setSupplyTarget(address))}
                />
              )}
              <NetworkInspectorProvider
                value={(nodeId, portId) => {
                  problemLocation.clear()
                  networkInspection.open(nodeId, portId)
                }}
              >
                <PlanningEditorProvider value={openPlanning}>
                  <BoundaryCommitProvider value={commitBoundary}>
                    <BoundaryBatchCommitProvider value={commitBoundaries}>
                      <RecipeEditorProvider
                        value={{
                          onEdit: id => workspace.openProperties(id, 'recipe', 'window'),
                          onAutoFill: autoFillEndpoints,
                        }}
                      >
                        <EndpointEditorProvider
                          value={{ onEdit: id => workspace.openProperties(id, 'resources') }}
                        >
                          <NodeDataProvider value={{ updateNodeData }}>
                            <ReactFlow
                              deleteKeyCode={null}
                              nodes={displayedNodes}
                              edges={displayedEdges}
                              onNodesChange={onNodesChange}
                              onEdgesChange={onEdgesChange}
                              minZoom={0.08}
                              maxZoom={1.35}
                              onNodeDragStart={takeSnapshot}
                              onConnect={onConnect}
                              isValidConnection={isValidConnection}
                              onEdgeDoubleClick={onEdgeDoubleClick}
                              onPaneClick={handleCloseMenus}
                              onNodeClick={handleCloseMenus}
                              defaultEdgeOptions={defaultEdgeOptions}
                              connectionLineStyle={{
                                stroke: 'var(--edge-default)',
                                strokeWidth: 2,
                              }}
                              nodeTypes={nodeTypes}
                              edgeTypes={edgeTypes}
                              onInit={instance => {
                                reactFlowRef.current = instance
                              }}
                              fitView
                              fitViewOptions={fitViewOptions}
                              proOptions={proOptions}
                            >
                              {loadedGraphToFit && (
                                <FitLoadedGraph
                                  nodes={loadedGraphToFit}
                                  onDone={() => setLoadedGraphToFit(null)}
                                />
                              )}
                              <UpdateInternalsBridge
                                onReady={fn => {
                                  updateNodeInternalsRef.current = fn
                                }}
                              />
                              <Background
                                variant={BackgroundVariant.Dots}
                                gap={24}
                                size={1}
                                color={backgroundDotColor}
                              />
                              <GroupFrames groups={groups} />
                              <LocalizedFlowControls />
                            </ReactFlow>
                          </NodeDataProvider>
                        </EndpointEditorProvider>
                      </RecipeEditorProvider>
                    </BoundaryBatchCommitProvider>
                  </BoundaryCommitProvider>
                </PlanningEditorProvider>
              </NetworkInspectorProvider>
            </div>
            <WorkspaceProperties
              workspace={workspace}
              node={propertyNode}
              nodes={nodes}
              edges={edges}
              recipe={editingNode}
              endpoint={editingEndpoint}
              onSaveRecipe={handleSaveEditor}
              onSaveEndpoint={handleSaveEndpoint}
              registerDraft={guard.register}
              error={editorError}
              getDocumentIdentity={getDocumentIdentity}
              requestEdit={guard.request}
            />
          </div>
        </section>
      </main>
    </DocumentEditProvider>
  )
}
