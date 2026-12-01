import { lazy, type ComponentProps, type RefObject } from 'react'
import type { useApplicationCommands } from '../../commands/useApplicationCommands'
import { DocumentDialogs } from '../../document/DocumentDialogs'
import { ProductHelpDialog } from '../../components/ProductHelpDialog'
import { ShortcutHelp } from '../../components/ShortcutHelp'
import { RecipeSupplyDialog } from '../RecipeSupplyDialog'
import { ExampleDialog } from '../ExampleDialog'
import { LazyDialog } from './LazyDialog'

const SettingsPage = lazy(() =>
  import('../../components/SettingsPage').then(module => ({ default: module.SettingsPage })),
)
const ConstructionReportDialog = lazy(() =>
  import('../ConstructionReportDialog').then(module => ({
    default: module.ConstructionReportDialog,
  })),
)
const ParameterScanDialog = lazy(() =>
  import('../ParameterScanDialog').then(module => ({ default: module.ParameterScanDialog })),
)
const ConstraintTrialDialog = lazy(() =>
  import('../ConstraintTrialDialog').then(module => ({ default: module.ConstraintTrialDialog })),
)
const NetworkTraceDialog = lazy(() =>
  import('../NetworkTraceDialog').then(module => ({ default: module.NetworkTraceDialog })),
)

/** Source of the existing application UI owners. */
type ApplicationCommands = ReturnType<typeof useApplicationCommands>
/** Shared document review, admission and File destination capabilities. */
type DocumentDialogProps = ComponentProps<typeof DocumentDialogs>
/** UI-only inputs used by the adjacent workspace dialogs. */
type WorkspaceDialogsProps = DocumentDialogProps & {
  file: DocumentDialogProps['file'] &
    Pick<ApplicationCommands['file'], 'showExamples' | 'closeExamples'>
  shell: Pick<
    ApplicationCommands['shell'],
    'showSettings' | 'closeSettings' | 'helpPage' | 'closeHelp' | 'showShortcuts' | 'closeShortcuts'
  >
  view: Pick<
    ApplicationCommands['view'],
    | 'showConstructionReport'
    | 'closeConstructionReport'
    | 'showParameterScan'
    | 'closeParameterScan'
  >
  select: Pick<
    ApplicationCommands['select'],
    'traceMode' | 'includeGlobalBus' | 'traceViewport' | 'closeTrace'
  >
  theme: ComponentProps<typeof SettingsPage>['theme']
  toggleTheme: ComponentProps<typeof SettingsPage>['toggleTheme']
  helpCommands: ComponentProps<typeof ShortcutHelp>['commands']
  onLoadExample: ComponentProps<typeof ExampleDialog>['onLoad']
  supply?: ComponentProps<typeof RecipeSupplyDialog> | null
  trial?: ComponentProps<typeof ConstraintTrialDialog> | null
  fileInputRef: RefObject<HTMLInputElement | null>
  onImportSelection: NonNullable<ComponentProps<'input'>['onChange']>
}

/** Compose existing workspace modal destinations in their application sibling order.
 * @param props - Current UI state and explicit capabilities of existing owners.
 * @param props.file - Existing File dialog state and close actions.
 * @param props.document - Shared save, open and synchronous snapshot actions.
 * @param props.guard - Shared draft review, admission and cancellation lifetime.
 * @param props.session - Current document identity reader.
 * @param props.pasteReview - Pending review from the clipboard owner.
 * @param props.shell - Settings and Help visibility and close actions.
 * @param props.view - Construction report and parameter scan destinations.
 * @param props.select - Trace mode, options, captured viewport and close action.
 * @param props.theme - Current application theme.
 * @param props.toggleTheme - Existing theme preference action.
 * @param props.helpCommands - Current registry projection for shortcut help.
 * @param props.onLoadExample - Root-owned replacement and successful graph capture.
 * @param props.supply - Current supply picker inputs when that entry is available.
 * @param props.trial - Current constraint trial inputs when that entry is available.
 * @param props.fileInputRef - Persistent input shared with the document facade.
 * @param props.onImportSelection - Existing file selection handler.
 * @returns Modal siblings and the persistent import input, without an extra DOM element.
 */
export function WorkspaceDialogs({
  file,
  document,
  guard,
  session,
  pasteReview,
  shell,
  view,
  select,
  theme,
  toggleTheme,
  helpCommands,
  onLoadExample,
  supply,
  trial,
  fileInputRef,
  onImportSelection,
}: WorkspaceDialogsProps) {
  return (
    <>
      {shell.showSettings && (
        <LazyDialog onClose={shell.closeSettings}>
          <SettingsPage theme={theme} toggleTheme={toggleTheme} onClose={shell.closeSettings} />
        </LazyDialog>
      )}
      <DocumentDialogs
        file={file}
        document={document}
        guard={guard}
        session={session}
        pasteReview={pasteReview}
      />
      {shell.helpPage && <ProductHelpDialog page={shell.helpPage} onClose={shell.closeHelp} />}
      {view.showConstructionReport && (
        <LazyDialog onClose={view.closeConstructionReport}>
          <ConstructionReportDialog onClose={view.closeConstructionReport} />
        </LazyDialog>
      )}
      {supply && <RecipeSupplyDialog {...supply} />}
      {file.showExamples && <ExampleDialog onClose={file.closeExamples} onLoad={onLoadExample} />}
      {view.showParameterScan && (
        <LazyDialog onClose={view.closeParameterScan}>
          <ParameterScanDialog onClose={view.closeParameterScan} />
        </LazyDialog>
      )}
      {trial && (
        <LazyDialog onClose={trial.onClose}>
          <ConstraintTrialDialog {...trial} />
        </LazyDialog>
      )}
      {select.traceMode && (
        <LazyDialog onClose={select.closeTrace}>
          <NetworkTraceDialog
            mode={select.traceMode}
            includeGlobalBus={select.includeGlobalBus}
            viewport={select.traceViewport}
            request={guard.request}
            onClose={select.closeTrace}
          />
        </LazyDialog>
      )}
      {shell.showShortcuts && (
        <ShortcutHelp commands={helpCommands} onClose={shell.closeShortcuts} />
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json"
        onChange={onImportSelection}
        style={{ display: 'none' }}
      />
    </>
  )
}
