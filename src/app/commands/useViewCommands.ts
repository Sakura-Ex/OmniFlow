import { useState } from 'react'
import type { FitViewOptions } from 'reactflow'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { useEdgeDisplayStore } from '@/features/settings/edgeDisplay.store'
import { createViewCommands } from './viewCommands'

/** Canvas capabilities read the mounted flow only when an action is invoked. */
type ViewActions = Pick<
  Parameters<typeof createViewCommands>[0],
  'nodes' | 'edges' | 'canReturn'
> & {
  request: RequestDocumentEdit
  /**
   * Fit the viewport to the requested canvas area.
   * @param options - React Flow viewport fit options.
   */
  fitView: (options: FitViewOptions) => void
  /**
   * Apply the requested zoom multiplier.
   * @param zoom - Zoom level, where 1 is actual size.
   */
  zoomTo: (zoom: number) => void
  /** Restore the viewport saved before inspection. */
  returnView: () => void
}

/** Own View visibility and entry orchestration while retaining direct navigation/preferences.
 * @param actions - Current graph, workspace return action and event-time flow capabilities.
 * @returns Bound commands, existing panel/dialog state and direct close actions.
 */
export function useViewCommands(actions: ViewActions) {
  const [showResults, setShowResults] = useState(true)
  const [showConstructionReport, setShowConstructionReport] = useState(false)
  const [showParameterScan, setShowParameterScan] = useState(false)
  const [problemBrowserRequest, setProblemBrowserRequest] = useState(0)
  const nodeDisplayMode = useNodeDisplayStore(state => state.mode)
  const selectMode = useNodeDisplayStore(state => state.selectMode)
  const showEdgeLabels = useEdgeDisplayStore(state => state.showLabels)
  const toggleEdgeLabels = useEdgeDisplayStore(state => state.toggle)
  return {
    commands: createViewCommands({
      nodes: actions.nodes,
      edges: actions.edges,
      canReturn: actions.canReturn,
      showResults,
      showEdgeLabels,
      nodeDisplayMode,
      /**
       * Fit the whole graph into view with standard padding.
       * @returns {void}
       */
      onFitView: () => actions.fitView({ padding: 0.2 }),
      /** Fit around selected nodes and endpoint nodes of selected edges. */
      onFocusSelection: () => {
        const selected = new Set(actions.nodes.filter(node => node.selected).map(node => node.id))
        actions.edges
          .filter(edge => edge.selected)
          .forEach(edge => {
            selected.add(edge.source)
            selected.add(edge.target)
          })
        actions.fitView({
          nodes: actions.nodes.filter(node => selected.has(node.id)),
          padding: 0.3,
        })
      },
      onReturnView: actions.returnView,
      /**
       * Set zoom to actual size.
       * @returns {void}
       */
      onZoom100: () => actions.zoomTo(1),
      /**
       * Open or refocus the problem browser using a new request identifier.
       * @returns {void}
       */
      onLocateProblems: () => setProblemBrowserRequest(value => value + 1),
      /** Request authorization to open the construction report. */
      onConstructionReport: () => {
        actions.request(() => setShowConstructionReport(true))
      },
      /** Request authorization to open the parameter scan. */
      onParameterScan: () => {
        actions.request(() => setShowParameterScan(true))
      },
      /**
       * Switch the visibility of the results panel.
       * @returns {void}
       */
      onToggleResults: () => setShowResults(value => !value),
      onToggleEdgeLabels: toggleEdgeLabels,
      onSelectNodeDisplay: selectMode,
    }),
    showResults,
    showConstructionReport,
    showParameterScan,
    problemBrowserRequest,
    /**
     * Reveal the results panel.
     * @returns {void}
     */
    openResults: () => setShowResults(true),
    /**
     * Dismiss the construction report dialog.
     * @returns {void}
     */
    closeConstructionReport: () => setShowConstructionReport(false),
    /**
     * Dismiss the parameter scan dialog.
     * @returns {void}
     */
    closeParameterScan: () => setShowParameterScan(false),
  }
}
