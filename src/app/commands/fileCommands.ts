import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import type { LocalDocumentsMode } from '../workspace/LocalDocumentsDialog'
import type { Command } from './command'

/** File capabilities supplied by the shell; absence means visibly unavailable. */
export interface FileCommandBindings {
  request: RequestDocumentEdit
  newDocument?: Command['run']
  openLocalDocuments?: (mode: LocalDocumentsMode) => void
  save?: Command['run']
  importJson?: Command['run']
  exportJson?: Command['run']
  openExamples?: Command['run']
  openScenarios?: Command['run']
  openRecovery?: Command['run']
}

/** Bind File metadata and entry authorization without taking over document IO.
 * @param bindings - Current shell capabilities and its existing draft arbiter.
 * @returns Ordered File entries, including separators and the unavailable extraction action.
 */
export function createFileCommands(bindings: FileCommandBindings): readonly (Command | null)[] {
  const guarded = (action: Command['run']): Command['run'] =>
    action
      ? () => {
          bindings.request(() => {
            void action()
          })
        }
      : undefined
  const openLocal = (mode: LocalDocumentsMode) =>
    bindings.openLocalDocuments ? guarded(() => bindings.openLocalDocuments?.(mode)) : undefined
  return [
    { id: 'file.new', labelKey: 'action.new', icon: 'plus', run: guarded(bindings.newDocument) },
    { id: 'file.open', labelKey: 'action.open', icon: 'folder', run: openLocal('open') },
    { id: 'file.recent', labelKey: 'action.recent', icon: 'clock', run: openLocal('recent') },
    null,
    { id: 'file.save', labelKey: 'action.save', icon: 'save', run: guarded(bindings.save) },
    { id: 'file.saveAs', labelKey: 'action.saveAs', icon: 'save', run: openLocal('saveAs') },
    // These dialogs arbitrate drafts when saving/applying, rather than on entry.
    {
      id: 'file.scenarios',
      labelKey: 'scenario.title',
      icon: 'folder',
      run: bindings.openScenarios,
    },
    { id: 'file.recovery', labelKey: 'recovery.title', icon: 'clock', run: bindings.openRecovery },
    null,
    {
      id: 'file.import',
      labelKey: 'action.import',
      icon: 'upload',
      run: guarded(bindings.importJson),
    },
    { id: 'file.export', labelKey: 'action.export', icon: 'download', run: bindings.exportJson },
    { id: 'file.extractSelection', labelKey: 'action.extractSelection', icon: 'duplicate' },
    null,
    {
      id: 'file.example',
      labelKey: 'action.example',
      icon: 'folder',
      run: guarded(bindings.openExamples),
    },
  ]
}
