import type { Edge } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import type { NetworkTraceMode } from '@/features/calculation/analysis/networkTrace'
import type { Command } from './command'
import { canvasShortcuts } from './shortcutMetadata'

/** Selection owners retain their existing mutations and preview state. */
interface SelectBindings {
  nodes: readonly GraphNode[]
  edges: readonly Edge[]
  request: RequestDocumentEdit
  /** Select every canvas node and edge. */
  handleSelectAll: () => void
  /** Deselect all canvas nodes and edges. */
  handleClearSelection: () => void
  /** Invert the current canvas selection. */
  handleInvertSelection: () => void
  /**
   * Start a network trace from the selection.
   * @param mode - Direction in which to trace connected nodes.
   */
  onTraceSelection: (mode: NetworkTraceMode) => void
  includeGlobalBus: boolean
  /** Include or exclude global bus connections in network traces. */
  onToggleGlobalBus: () => void
}

/** Bind selection availability and each owner's entry policy for menu and keyboard.
 * @param bindings - Current graph selection, preview options and owning actions.
 * @returns Ten commands; trace application remains separately authorized by its dialog.
 */
export function createSelectCommands(bindings: SelectBindings) {
  /**
   * Wrap a selection action in the draft leave guard.
   * @param action - Selection action to authorize.
   * @returns Command callback that requests authorization before changing the selection.
   */
  const guarded = (action: () => void) => () => {
    bindings.request(action)
  }
  const selectedNodeCount = bindings.nodes.filter(node => node.selected).length
  /**
   * Build a trace command that requires a graph selection.
   * @param mode - Traversal mode.
   * @param labelKey - Translation key for the menu item.
   * @param icon - Icon shown next to the label.
   * @returns Trace command for the requested traversal mode.
   */
  const trace = (
    mode: NetworkTraceMode,
    labelKey: Command['labelKey'],
    icon: Command['icon'],
  ): Command => ({
    id: `select.${mode}`,
    labelKey,
    icon,
    enabled: mode === 'between' ? selectedNodeCount === 2 : selectedNodeCount > 0,
    /** Start a trace using the command’s configured traversal mode. */
    run: () => {
      bindings.request(() => bindings.onTraceSelection(mode))
    },
  })
  return {
    selectAll: {
      ...canvasShortcuts.selectAll,
      id: 'select.all',
      icon: 'selectAll',
      enabled: bindings.nodes.length > 0,
      run: guarded(bindings.handleSelectAll),
    },
    clearSelection: {
      ...canvasShortcuts.clearSelection,
      id: 'select.clear',
      preventDefault: false,
      icon: 'clearSelection',
      enabled: selectedNodeCount > 0 || bindings.edges.some(edge => edge.selected),
      run: guarded(bindings.handleClearSelection),
    },
    invertSelection: {
      id: 'select.invert',
      labelKey: 'action.invertSelection',
      icon: 'selectAll',
      enabled: bindings.nodes.length > 0,
      run: bindings.handleInvertSelection,
    },
    upstream: trace('upstream', 'action.selectUpstream', 'undo'),
    downstream: trace('downstream', 'action.selectDownstream', 'redo'),
    directUpstream: trace('directUpstream', 'action.selectDirectUpstream', 'undo'),
    directDownstream: trace('directDownstream', 'action.selectDirectDownstream', 'redo'),
    connected: trace('connected', 'action.selectConnectedLine', 'link'),
    between: trace('between', 'action.selectBetweenNodes', 'link'),
    includeGlobalBus: {
      id: 'select.includeGlobalBus',
      labelKey: 'action.includeGlobalBus',
      icon: 'link',
      checked: bindings.includeGlobalBus,
      run: bindings.onToggleGlobalBus,
    },
  } satisfies Record<
    'selectAll' | 'clearSelection' | 'invertSelection' | NetworkTraceMode | 'includeGlobalBus',
    Command
  >
}

/** Bound selection commands, including only the existing Ctrl+A and Escape keys. */
export type SelectCommands = ReturnType<typeof createSelectCommands>
