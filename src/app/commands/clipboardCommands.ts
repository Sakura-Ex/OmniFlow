import type { GraphNode } from '@/common/types/graphNode'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import type { Command } from './command'
import { canvasShortcuts } from './shortcutMetadata'

/** Clipboard state and mutations remain with useClipboard and the existing draft arbiter. */
interface ClipboardBindings {
  nodes: readonly GraphNode[]
  request: RequestDocumentEdit
  handleCopy: () => Promise<unknown>
  handleCut: () => Promise<void>
  handlePaste: () => Promise<void>
  handleDuplicate: () => void
}

/** Bind clipboard entry policy without replacing the owner's asynchronous authorization.
 * @param bindings - Current selection, clipboard owner and application draft entry.
 * @returns Four commands shared by menu presentation and keyboard dispatch.
 */
export function createClipboardCommands(bindings: ClipboardBindings) {
  const guarded = (action: () => void | Promise<void>) => () => {
    bindings.request(() => {
      void action()
    })
  }
  const hasSelectedNodes = bindings.nodes.some(node => node.selected)
  return {
    copy: {
      ...canvasShortcuts.copy,
      id: 'edit.copy',
      icon: 'copy',
      enabled: hasSelectedNodes,
      run: async () => {
        await bindings.handleCopy()
      },
    },
    cut: {
      ...canvasShortcuts.cut,
      id: 'edit.cut',
      icon: 'cut',
      enabled: hasSelectedNodes,
      run: guarded(bindings.handleCut),
    },
    paste: {
      ...canvasShortcuts.paste,
      id: 'edit.paste',
      icon: 'paste',
      run: guarded(bindings.handlePaste),
    },
    duplicate: {
      ...canvasShortcuts.duplicate,
      id: 'edit.duplicate',
      icon: 'duplicate',
      enabled: hasSelectedNodes,
      run: guarded(bindings.handleDuplicate),
    },
  } satisfies Record<'copy' | 'cut' | 'paste' | 'duplicate', Command>
}

/** Bound clipboard commands, including their current shortcut keys. */
export type ClipboardCommands = ReturnType<typeof createClipboardCommands>
