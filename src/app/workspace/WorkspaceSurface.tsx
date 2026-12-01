import { useMemo, type ComponentProps } from 'react'
import { MenuBar } from '@/app/components/MenuBar'
import type { useMenuController } from '@/app/components/useMenuController'
import type { useApplicationCommands } from '@/app/commands/useApplicationCommands'
import type { useDocumentSession } from '@/app/document/useDocumentSession'
import type { Locale } from '@/common/i18n'
import { CoreResultSummary } from '@/features/canvas/components/CoreResultSummary'
import { presentFlowEdges, presentFlowNodes } from '@/features/canvas/flowPresentation'
import type { useClipboard } from '@/features/file-io/hooks/useClipboard'
import { CanvasScene } from './CanvasScene'
import { NetworkOverviewPanel } from './NetworkOverviewPanel'
import { WorkspaceBrowser } from './WorkspaceBrowser'
import { WorkspaceNotices } from './WorkspaceNotices'
import { WorkspaceProperties } from './WorkspaceProperties'
import type { useEditorGuard } from './useEditorGuard'
import type { useNetworkInspection } from './useNetworkInspection'
import type { useProblemLocation } from './useProblemLocation'
import type { useWorkspace } from './useWorkspace'
import type { useWorkspaceViewportBindings } from './workspaceViewportBindings'
import styles from './Workspace.module.css'

/** Canvas renderer inputs shared with the work area. */
type SceneProps = ComponentProps<typeof CanvasScene>
/** Document and calculation status shown on the menu. */
type MenuStatusProps = Pick<ComponentProps<typeof MenuBar>, 'documentName' | 'isDirty' | 'status'>

/** Presentation inputs and capabilities borrowed from the application owners. */
type WorkspaceSurfaceProps = Pick<SceneProps, 'nodes' | 'edges'> & {
  locale: Locale
  workspace: ReturnType<typeof useWorkspace>
  commands: Pick<ReturnType<typeof useApplicationCommands>, 'registry' | 'arrange' | 'view'>
  menus: ReturnType<typeof useMenuController>
  menuStatus: MenuStatusProps
  guard: Pick<ReturnType<typeof useEditorGuard>, 'request' | 'register'>
  session: Pick<
    ReturnType<typeof useDocumentSession>,
    'getDocumentIdentity' | 'recoveryError' | 'retryRecovery'
  >
  clipboard: Pick<ReturnType<typeof useClipboard>, 'pasteNotice' | 'dismissPasteNotice'>
  networkInspection: ReturnType<typeof useNetworkInspection>
  problemLocation: ReturnType<typeof useProblemLocation>
  locations: ReturnType<typeof useWorkspaceViewportBindings>
  canvas: Omit<SceneProps, 'nodes' | 'edges' | 'onCanvasClick'>
  editor: Pick<
    ComponentProps<typeof WorkspaceProperties>,
    'recipe' | 'endpoint' | 'onSaveRecipe' | 'onSaveEndpoint' | 'error'
  >
  library: Pick<ComponentProps<typeof WorkspaceBrowser>, 'onInstantiate' | 'getPosition'>
  onTrial: (id: string) => void
  onFindProducer: ComponentProps<typeof NetworkOverviewPanel>['onFindProducer']
}

/** Compose the browser, canvas surface and property editors around the same live graph.
 * @param props - Current graph, presentation state and application-owned actions.
 * @returns Workspace layout with the original panel and canvas lifetimes.
 */
export function WorkspaceSurface(props: WorkspaceSurfaceProps) {
  const {
    nodes,
    edges,
    locale,
    workspace,
    commands: { registry, arrange, view },
    menus,
    menuStatus,
    guard,
    session,
    clipboard,
    networkInspection,
    problemLocation,
    locations,
    canvas,
    editor,
    library,
    onTrial,
    onFindProducer,
  } = props
  const displayedNodes = useMemo(
    () => presentFlowNodes(nodes, networkInspection.nodeIds, problemLocation.nodeIds),
    [nodes, networkInspection.nodeIds, problemLocation.nodeIds],
  )
  const displayedEdges = useMemo(
    () => presentFlowEdges(edges, networkInspection.edgeIds, problemLocation.edgeIds, locale),
    [edges, networkInspection.edgeIds, problemLocation.edgeIds, locale],
  )
  const propertyNode = nodes.find(node => node.id === workspace.target.id)

  return (
    <div className={styles.workspace}>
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
        onLocateMany={locations.locateBrowserMembers}
        {...library}
      />
      <div className={styles.canvas}>
        <div className={styles.canvasOverlay}>
          <MenuBar
            registry={registry}
            {...menuStatus}
            menuRef={menus.menuRef}
            openMenu={menus.openMenu}
            setOpenMenu={menus.setOpenMenu}
            handleMenuAction={menus.handleMenuAction}
          />
          <WorkspaceNotices
            pasteNotice={clipboard.pasteNotice}
            onDismissPasteNotice={clipboard.dismissPasteNotice}
            recoveryError={session.recoveryError}
            onRetryRecovery={session.retryRecovery}
            layoutFailure={arrange.layoutFailure}
            onClearLayoutFailure={arrange.clearLayoutFailure}
            hasProblemLocation={Boolean(problemLocation.location)}
            locatedNodeCount={problemLocation.nodeIds.size}
            locatedEdgeCount={problemLocation.edgeIds.size}
            onClearProblemLocation={problemLocation.clear}
            canReturn={workspace.canReturn}
            onReturnView={workspace.returnView}
            problemBrowserRequest={view.problemBrowserRequest}
            onLocate={locations.locateProblem}
            onTrial={id => onTrial(id ?? '')}
          />
        </div>
        <CoreResultSummary showDetails={view.showResults} onShowDetails={view.openResults} />
        {networkInspection.address && (
          <NetworkOverviewPanel
            inspection={networkInspection}
            onLocate={locations.locateNetworkMembers}
            onReturn={workspace.returnView}
            canReturn={workspace.canReturn}
            onFindProducer={address => guard.request(() => onFindProducer(address))}
          />
        )}
        <CanvasScene
          {...canvas}
          nodes={displayedNodes}
          edges={displayedEdges}
          onCanvasClick={menus.closeMenus}
        />
      </div>
      <WorkspaceProperties
        {...editor}
        workspace={workspace}
        node={propertyNode}
        nodes={nodes}
        edges={edges}
        registerDraft={guard.register}
        getDocumentIdentity={session.getDocumentIdentity}
        requestEdit={guard.request}
      />
    </div>
  )
}
