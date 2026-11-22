import { dispatchCommand } from '@/app/commands/command'
import { useApplicationCommands } from '@/app/commands/useApplicationCommands'
import { runAuthorizedDocumentOperation } from '@/app/document/authorizedDocumentOperation'
import type { GraphNode as RFNode } from '@/common/types/graphNode'
import { WorkspaceBrowser } from '@/app/workspace/WorkspaceBrowser'
import { CanvasScene } from '@/app/workspace/CanvasScene'
import { useTranslation } from '@/common/i18n'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { useDocumentSession } from '@/app/document/useDocumentSession'
import { WorkspaceDialogs } from '@/app/workspace/dialogs/WorkspaceDialogs'
import { WorkspaceNotices } from '@/app/workspace/WorkspaceNotices'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactFlowInstance, Edge as RFEdge } from 'reactflow'
import { CoreResultSummary } from '@/features/canvas/components/CoreResultSummary'
import { presentFlowEdges, presentFlowNodes } from '@/features/canvas/flowPresentation'
import { useCanvasState } from '@/features/canvas/hooks/useCanvasState'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { useTheme } from '@/hooks/useTheme'
import { useMenuController } from '@/app/components/useMenuController'
import { useCanvasOperations } from '@/features/canvas/hooks/useCanvasOperations'
import { useClipboard } from '@/features/file-io/hooks/useClipboard'
import { useDocumentFacade } from '@/app/document/useDocumentFacade'
import { useKeyboardShortcuts } from '@/app/commands/useKeyboardShortcuts'
import { useNodeEditor } from '@/app/editors/useNodeEditor'
import type { EditorFailure } from '@/app/editors/editorCommit'
import { useCalculation } from '@/features/calculation/hooks/useCalculation'
import { useNodeOperations } from '@/features/recipe/hooks/useNodeOperations'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { MenuBar } from '@/app/components/MenuBar'
import {
  initialNodes,
  initialEdges,
  initialConfiguration,
  initialEnvironment,
} from '@/features/canvas/canvas.initialState'
import { normalizeCanvasNode } from '@/features/canvas/canvas.validators'
import type { RecipeInstantiationPlan } from '@/features/recipe-library/instantiation'
import { instantiateLibrarySelection as applyLibrarySelection } from '@/app/document/instantiateLibrarySelection'
import { useEditorGuard } from '@/app/workspace/useEditorGuard'
import { NetworkOverviewPanel } from '@/app/workspace/NetworkOverviewPanel'
import type { RecipeSupplyAddress } from '@/features/recipe-library/recipeSupply'
import { useNetworkInspection } from '@/app/workspace/useNetworkInspection'
import { useProblemLocation } from '@/app/workspace/useProblemLocation'
import {
  useWorkspaceViewportBindings,
  useViewportCenter,
} from '@/app/workspace/workspaceViewportBindings'
import { useWorkspace } from '@/app/workspace/useWorkspace'
import { WorkspaceProperties } from '@/app/workspace/WorkspaceProperties'
import workspaceStyles from '@/app/workspace/Workspace.module.css'
import './App.css'

const STORAGE_KEY = 'omniflow.canvas.v1'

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
  /**
   * Replace the nodes through the canvas store.
   * @param value - Complete node list to publish.
   */
  const setNodes = useCallback((value: RFNode[]) => _setNodes(value), [_setNodes])
  /**
   * Replace the edges through the canvas store.
   * @param value - Complete edge list to publish.
   */
  const setEdges = useCallback((value: RFEdge[]) => _setEdges(value), [_setEdges])
  const calculationStatus = useCanvasStore(state => state.calculationStatus)
  const isDirty = useCanvasStore(state => state.isDirty)
  const groups = useCanvasStore(state => state.groups)
  const displayedNodes = useMemo(
    () => presentFlowNodes(nodes, networkInspection.nodeIds, problemLocation.nodeIds),
    [nodes, networkInspection.nodeIds, problemLocation.nodeIds],
  )
  const displayedEdges = useMemo(
    () => presentFlowEdges(edges, networkInspection.edgeIds, problemLocation.edgeIds, locale),
    [edges, networkInspection.edgeIds, problemLocation.edgeIds, locale],
  )
  const { theme, toggleTheme } = useTheme()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const reactFlowRef = useRef<ReactFlowInstance | null>(null)
  const updateNodeInternalsRef = useRef<((nodeId: string) => void) | null>(null)
  /**
   * Refresh React Flow's handle measurements for a node.
   * @param nodeId - Identifier of the updated node.
   */
  const updateNodeInternals = useCallback((nodeId: string) => {
    updateNodeInternalsRef.current?.(nodeId)
  }, [])

  const history = useUndoRedo({
    setNodes,
    setEdges,
  })
  const { takeSnapshot, commitEdit } = history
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

  const getViewportCenter = useViewportCenter(reactFlowRef)

  const canvasOperations = useCanvasOperations({
    takeSnapshot,
    getViewportCenter,
  })
  const { isValidConnection, onConnect, onEdgeDoubleClick, handleDeleteSelected } = canvasOperations

  const guard = useEditorGuard()
  const documentSession = useDocumentSession()
  const {
    confirmReplace,
    getDocumentIdentity,
    invalidateDocumentIdentity,
    recoveryError,
    retryRecovery,
  } = documentSession
  const clipboard = useClipboard({
    nodesRef,
    edgesRef,
    setNodes: _setNodes,
    setEdges: _setEdges,
    commitEdit,
    onDeleteSelected: handleDeleteSelected,
    getDocumentIdentity,
    requestDocumentEdit: guard.request,
    /**
     * Submit an operation through the current document session.
     * @param operation - Operation to prepare and commit after authorization.
     * @returns Promise for the operation's committed or cancelled outcome.
     */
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
    commitBoundary,
    commitBoundaries,
  } = useNodeEditor({ setNodes, commitEdit, updateNodeInternals, onError: setEditorError })
  /**
   * Insert a recipe library plan through the document history.
   * @param plan - Library insertion plan.
   * @returns Promise that settles after insertion and dispatching the canvas fit.
   */
  const instantiateLibrarySelection = async (plan: RecipeInstantiationPlan): Promise<void> => {
    await applyLibrarySelection(plan, { guard, getDocumentIdentity, commit: commitEdit })
    void reactFlowRef.current?.fitView({ nodes: plan.nodes, padding: 0.3, maxZoom: 1 })
  }
  const workspace = useWorkspace({
    nodes,
    edges,
    flow: reactFlowRef,
    request: guard.request,
    /**
     * Close the current editor and activate the editor for the requested node and section.
     * @param id - Canvas node identifier.
     * @param section - Requested editor section.
     */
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
  const documentFacade = useDocumentFacade({
    storageKey: STORAGE_KEY,
    fileInputRef,
    nodesRef,
    edgesRef,
    setNodes,
    setEdges,
    commitEdit,
    session: documentSession,
    guard,
    clearHistory: history.clearHistory,
    resetWorkspace,
    closeNetworkInspection,
    clearProblemLocation,
    /**
     * Hide the local documents dialog.
     * @returns {void}
     */
    closeLocalDocuments: () => file.closeLocalDocuments(),
    /** Restore the viewport to its initial position and zoom. */
    resetViewport: () => {
      reactFlowRef.current?.setViewport({ x: 0, y: 0, zoom: 1 })
    },
    normalizeCanvasNode,
    resetSystemStats,
  })
  const {
    handleSaveCanvas,
    activeDocumentName,
    handleNewDocument,
    handleLoadExample,
    handleExportJson,
    handleImportClick,
    handleImportSelection,
  } = documentFacade

  const menus = useMenuController()

  const [loadedGraphToFit, setLoadedGraphToFit] = useState<RFNode[] | null>(null)
  const [trialLimit, setTrialLimit] = useState<string | null>(null)
  const [supplyTarget, setSupplyTarget] = useState<RecipeSupplyAddress | null>(null)
  const { registry, file, select, arrange, view, shell } = useApplicationCommands({
    nodes,
    edges,
    groups,
    request: guard.request,
    resetGuard,
    operations: canvasOperations,
    autoFillSelected: handleAutoFillSelected,
    history,
    clipboard,
    document: { confirmReplace, invalidateDocumentIdentity, getDocumentIdentity },
    file: {
      newDocument: handleNewDocument,
      save: handleSaveCanvas,
      importJson: handleImportClick,
      exportJson: handleExportJson,
    },
    workspace,
    flow: {
      /**
       * Read the current React Flow viewport.
       * @returns Current viewport, or the origin at actual size if the canvas is unmounted.
       */
      getViewport: () => reactFlowRef.current?.getViewport() ?? { x: 0, y: 0, zoom: 1 },
      /**
       * Read the canvas nodes and their measured dimensions from React Flow.
       * @returns Rendered nodes if React Flow is mounted.
       */
      getMeasuredNodes: () => reactFlowRef.current?.getNodes(),
      /**
       * Fit the viewport around the requested canvas nodes.
       * @param options - React Flow viewport fit options.
       */
      fitView: options => {
        void reactFlowRef.current?.fitView(options)
      },
      /**
       * Set the viewport zoom.
       * @param zoom - Zoom multiplier, where 1 is actual size.
       */
      zoomTo: zoom => {
        reactFlowRef.current?.zoomTo(zoom)
      },
    },
    /**
     * Ask for a group name, using the provided value in the prompt.
     * @param initialName - Current name or an empty string for a new group.
     * @returns Entered name, or null on cancellation.
     */
    promptGroupName: initialName => window.prompt(t('workspace.groupName'), initialName),
    /**
     * Display the translated group edit error.
     * @param reason - Group operation rejection code.
     */
    onGroupRejected: reason => {
      if (reason === 'conflict' || reason === 'missing') window.alert(t(`workspace.${reason}`))
    },
    calculate: handleCalculate,
    isCalculating: calculationStatus === 'running',
  })
  /**
   * Open boundary planning for a node or open settings when no node is supplied.
   * @param id - Canvas node identifier.
   */
  const openPlanning = (id?: string) => {
    if (id) workspace.openProperties(id, 'boundaries')
    else void dispatchCommand(registry.settings)
  }
  useKeyboardShortcuts({
    commands: registry.keyboardCommands,
    isEditing:
      workspace.recipeWindow ||
      guard.asking ||
      shell.showSettings ||
      shell.showShortcuts ||
      select.traceMode !== null ||
      menus.openMenu !== null,
  })
  const { locateBrowserMembers, locateProblem, locateNetworkMembers } =
    useWorkspaceViewportBindings({
      flowRef: reactFlowRef,
      nodes,
      locateMany: workspace.locateMany,
      closeNetworkInspection: networkInspection.close,
      locateProblemEvidence: problemLocation.locate,
    })
  return (
    <DocumentEditProvider value={commitEdit}>
      <main className="app-shell" data-theme={theme}>
        <section className="canvas-shell">
          <WorkspaceDialogs
            pasteReview={clipboard.pasteReview}
            file={file}
            document={documentFacade}
            guard={guard}
            session={documentSession}
            shell={shell}
            view={view}
            select={select}
            theme={theme}
            toggleTheme={toggleTheme}
            helpCommands={registry.helpCommands}
            onLoadExample={id => {
              const loaded = handleLoadExample(id)
              if (loaded) setLoadedGraphToFit(useCanvasStore.getState().nodes)
              return loaded
            }}
            supply={
              supplyTarget
                ? {
                    address: supplyTarget,
                    getPosition: getViewportCenter,
                    onInstantiate: instantiateLibrarySelection,
                    /**
                     * Clear the recipe supply target to dismiss the dialog.
                     * @returns {void}
                     */
                    onClose: () => setSupplyTarget(null),
                  }
                : null
            }
            trial={
              trialLimit !== null
                ? {
                    limitId: trialLimit || undefined,
                    request: guard.request,
                    /**
                     * Clear the trial target to dismiss the constraint trial.
                     * @returns {void}
                     */
                    onClose: () => setTrialLimit(null),
                  }
                : null
            }
            fileInputRef={fileInputRef}
            onImportSelection={handleImportSelection}
          />
          <div className={workspaceStyles.workspace}>
            <WorkspaceBrowser
              open={workspace.objects}
              generation={workspace.generation}
              onClose={workspace.toggleObjects}
              onSelect={workspace.select}
              onLocate={workspace.locate}
              onReturn={workspace.returnView}
              canReturn={workspace.canReturn}
              onGroup={(action, onApplied) => arrange.requestGroup(action, { onApplied })}
              onSelectMany={workspace.selectMany}
              onLocateMany={locateBrowserMembers}
              onInstantiate={instantiateLibrarySelection}
              getPosition={getViewportCenter}
            />
            <div className={workspaceStyles.canvas}>
              <div className={workspaceStyles.canvasOverlay}>
                <MenuBar
                  registry={registry}
                  isDirty={isDirty}
                  documentName={activeDocumentName}
                  status={{ kind: calculationStatus }}
                  menuRef={menus.menuRef}
                  openMenu={menus.openMenu}
                  setOpenMenu={menus.setOpenMenu}
                  handleMenuAction={menus.handleMenuAction}
                />

                <WorkspaceNotices
                  pasteNotice={clipboard.pasteNotice}
                  onDismissPasteNotice={clipboard.dismissPasteNotice}
                  recoveryError={recoveryError}
                  onRetryRecovery={retryRecovery}
                  layoutFailure={arrange.layoutFailure}
                  onClearLayoutFailure={arrange.clearLayoutFailure}
                  hasProblemLocation={Boolean(problemLocation.location)}
                  locatedNodeCount={problemLocation.nodeIds.size}
                  locatedEdgeCount={problemLocation.edgeIds.size}
                  onClearProblemLocation={problemLocation.clear}
                  canReturn={workspace.canReturn}
                  onReturnView={workspace.returnView}
                  problemBrowserRequest={view.problemBrowserRequest}
                  onLocate={locateProblem}
                  onTrial={id => setTrialLimit(id ?? '')}
                />
              </div>
              <CoreResultSummary showDetails={view.showResults} onShowDetails={view.openResults} />
              {networkInspection.address && (
                <NetworkOverviewPanel
                  inspection={networkInspection}
                  onLocate={locateNetworkMembers}
                  onReturn={workspace.returnView}
                  canReturn={workspace.canReturn}
                  onFindProducer={address => guard.request(() => setSupplyTarget(address))}
                />
              )}
              <CanvasScene
                nodes={displayedNodes}
                edges={displayedEdges}
                groups={groups}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeDragStart={takeSnapshot}
                onConnect={onConnect}
                isValidConnection={isValidConnection}
                onEdgeDoubleClick={onEdgeDoubleClick}
                onCanvasClick={menus.closeMenus}
                onInit={instance => {
                  reactFlowRef.current = instance
                }}
                onUpdateNodeInternalsReady={fn => {
                  updateNodeInternalsRef.current = fn
                }}
                loadedGraphToFit={loadedGraphToFit}
                onLoadedGraphFitted={() => setLoadedGraphToFit(null)}
                networkInspector={(nodeId, portId) => {
                  problemLocation.clear()
                  networkInspection.open(nodeId, portId)
                }}
                planning={openPlanning}
                boundaryCommit={commitBoundary}
                boundaryBatchCommit={commitBoundaries}
                recipeEditor={{
                  /**
                   * Activate the requested editor from the canvas.
                   * @param id - Canvas node identifier.
                   * @returns {void}
                   */
                  onEdit: id => workspace.openProperties(id, 'recipe', 'window'),
                  onAutoFill: autoFillEndpoints,
                }}
                endpointEditor={{
                  /**
                   * Open endpoint resource properties from the canvas.
                   * @param id - Endpoint node identifier.
                   * @returns {void}
                   */
                  onEdit: id => workspace.openProperties(id, 'resources'),
                }}
                nodeData={{ updateNodeData }}
              />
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
