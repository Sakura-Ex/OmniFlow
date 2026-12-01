import type { Edge } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import { NODE_DISPLAY_MODES, type NodeDisplayMode } from '@/common/types/nodeDisplay'
import type { Command } from './command'

/** View owners supply presentation state and their existing entry policies. */
interface ViewBindings {
  nodes: readonly GraphNode[]
  edges: readonly Edge[]
  canReturn: boolean
  showResults: boolean
  showEdgeLabels: boolean
  nodeDisplayMode: NodeDisplayMode
  onFitView?: Command['run']
  onFocusSelection?: Command['run']
  onReturnView?: Command['run']
  onZoom100?: Command['run']
  onLocateProblems?: Command['run']
  onConstructionReport?: Command['run']
  onParameterScan?: Command['run']
  onToggleResults?: Command['run']
  onToggleEdgeLabels?: Command['run']
  /**
   * Set the node information shown on the canvas.
   * @param mode - Node display detail mode.
   */
  onSelectNodeDisplay?: (mode: NodeDisplayMode) => void
}

/** Bind View metadata and availability without reading refs or authorizing actions.
 * @param bindings - Current graph, display preferences and owning handlers.
 * @returns Twelve View commands with the original radio group and no shortcuts.
 */
export function createViewCommands(bindings: ViewBindings) {
  return {
    fitView: {
      id: 'view.fitView',
      labelKey: 'action.fitView',
      icon: 'fitView',
      enabled: bindings.nodes.length > 0,
      run: bindings.onFitView,
    },
    focusSelection: {
      id: 'view.focusSelection',
      labelKey: 'action.focusSelection',
      icon: 'fitView',
      enabled:
        bindings.nodes.some(node => node.selected) || bindings.edges.some(edge => edge.selected),
      run: bindings.onFocusSelection,
    },
    returnView: {
      id: 'view.returnView',
      labelKey: 'action.returnView',
      icon: 'undo',
      enabled: bindings.canReturn,
      run: bindings.onReturnView,
    },
    zoom100: {
      id: 'view.zoom100',
      labelKey: 'action.zoom100',
      icon: 'fitView',
      run: bindings.onZoom100,
    },
    locateProblems: {
      id: 'view.locateProblems',
      labelKey: 'action.locateProblemNodes',
      icon: 'warning',
      run: bindings.onLocateProblems,
    },
    constructionReport: {
      id: 'view.constructionReport',
      labelKey: 'build.title',
      icon: 'folder',
      run: bindings.onConstructionReport,
    },
    parameterScan: {
      id: 'view.parameterScan',
      labelKey: 'scan.title',
      icon: 'settings',
      enabled: bindings.nodes.length > 0,
      run: bindings.onParameterScan,
    },
    results: {
      id: 'view.results',
      labelKey: 'action.results',
      icon: 'check',
      checked: bindings.showResults,
      run: bindings.onToggleResults,
    },
    edgeLabels: {
      id: 'view.edgeLabels',
      labelKey: 'action.edgeLabels',
      icon: 'link',
      checked: bindings.showEdgeLabels,
      run: bindings.onToggleEdgeLabels,
    },
    nodeDisplay: NODE_DISPLAY_MODES.map((mode, index): Command => ({
      id: `view.nodeDisplay.${mode}`,
      labelKey: `nodeDisplay.${mode}`,
      icon: 'selectAll',
      radio: true,
      groupLabelKey: index === 0 ? 'nodeDisplay.label' : undefined,
      checked: bindings.nodeDisplayMode === mode,
      run: bindings.onSelectNodeDisplay ? () => bindings.onSelectNodeDisplay?.(mode) : undefined,
    })),
  } satisfies Record<
    | 'fitView'
    | 'focusSelection'
    | 'returnView'
    | 'zoom100'
    | 'locateProblems'
    | 'constructionReport'
    | 'parameterScan'
    | 'results'
    | 'edgeLabels',
    Command
  > & { nodeDisplay: Command[] }
}

/** Bound View commands; state and effects remain with the view owner. */
export type ViewCommands = ReturnType<typeof createViewCommands>
